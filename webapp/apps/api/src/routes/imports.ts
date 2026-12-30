import {
  commitImportRequestSchema,
  createImportFieldsSchema,
  importListQuerySchema,
  importParamsSchema,
  MAX_IMPORT_BYTES,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type AppEnv, serviceCtx } from "../context";
import { todayIn } from "../lib/dates";
import { fromZodError, validationError } from "../lib/errors";
import { created, ok, parseJson, parseParams, parseQuery } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import {
  commitImport,
  createImportPreview,
  getImport,
  listImports,
  previewRevertImport,
  revertImport,
  safeFilename,
} from "../services/imports";

const FILE_TOO_LARGE =
  "The file is larger than 5 MB. Split the tab into smaller CSV files.";
const FILE_REQUIRED = "Choose a CSV file to import.";
const CSV_ONLY =
  "Only .csv files can be imported. In Google Sheets use File → Download → CSV.";
// Room for the multipart boundaries and text fields around a file at the size limit.
const MULTIPART_OVERHEAD = 64 * 1024;

export const importsRoutes = new Hono<AppEnv>();

importsRoutes.post(
  "/",
  requireRole("editor"),
  bodyLimit({
    maxSize: MAX_IMPORT_BYTES + MULTIPART_OVERHEAD,
    onError: () => {
      throw validationError(FILE_TOO_LARGE, "file");
    },
  }),
  async (c) => {
    const body = await c.req.parseBody();
    const text = (key: string): string | undefined => {
      const value = body[key];
      return typeof value === "string" ? value : undefined;
    };
    const fields = createImportFieldsSchema.safeParse({
      kind: text("kind"),
      headerRow: text("headerRow") || undefined,
      splitVariants: text("splitVariants") || undefined,
    });
    if (!fields.success) throw fromZodError(fields.error);

    const file = body.file;
    if (!(file instanceof File)) throw validationError(FILE_REQUIRED, "file");
    if (!/\.csv$/i.test(file.name)) throw validationError(CSV_ONLY, "file");
    if (file.size > MAX_IMPORT_BYTES)
      throw validationError(FILE_TOO_LARGE, "file");

    const app = c.get("app");
    const preview = await createImportPreview(
      c.get("db"),
      {
        kind: fields.data.kind,
        filename: safeFilename(file.name),
        bytes: new Uint8Array(await file.arrayBuffer()),
        headerRow: fields.data.headerRow,
        splitVariants: fields.data.splitVariants,
        today: todayIn(app.env.APP_TIMEZONE, app.now()),
      },
      serviceCtx(c),
    );
    return created(c, preview);
  },
);

importsRoutes.get("/", requireRole("editor"), async (c) => {
  const query = parseQuery(c, importListQuerySchema);
  const { rows, total } = await listImports(c.get("db"), query);
  return ok(c, rows, { page: query.page, pageSize: query.pageSize, total });
});

importsRoutes.get("/:id", requireRole("editor"), async (c) => {
  const { id } = parseParams(c, importParamsSchema);
  return ok(c, await getImport(c.get("db"), id));
});

importsRoutes.post("/:id/commit", requireRole("editor"), async (c) => {
  const { id } = parseParams(c, importParamsSchema);
  const options = await parseJson(c, commitImportRequestSchema);
  const now = c.get("app").now();
  const result = await c
    .get("db")
    .transaction((tx) => commitImport(tx, id, options, serviceCtx(c), now));
  return ok(c, result);
});

importsRoutes.get("/:id/revert-preview", requireRole("admin"), async (c) => {
  const { id } = parseParams(c, importParamsSchema);
  return ok(c, await previewRevertImport(c.get("db"), id));
});

importsRoutes.post("/:id/revert", requireRole("admin"), async (c) => {
  const { id } = parseParams(c, importParamsSchema);
  const now = c.get("app").now();
  const result = await c
    .get("db")
    .transaction((tx) => revertImport(tx, id, serviceCtx(c), now));
  return ok(c, result);
});
