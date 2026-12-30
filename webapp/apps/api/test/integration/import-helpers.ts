import { type ImportKind, importPreviewSchema } from "@hobbystall/shared";
import { z } from "zod";
import type { Session, TestApp } from "../helpers";

/** Multipart POST /api/imports as `session` (the JSON `request` helper can't send FormData). */
export function uploadCsv(
  t: TestApp,
  session: Session,
  kind: ImportKind,
  csv: string,
  filename = kind + ".csv",
): Promise<Response> {
  const form = new FormData();
  form.set("kind", kind);
  form.set("file", new Blob([csv], { type: "text/csv" }), filename);
  const headers = Object.fromEntries(
    Object.entries(session.headers).filter(
      ([key]) => key.toLowerCase() !== "content-type",
    ),
  );
  return Promise.resolve(
    t.app.request("/api/imports", { method: "POST", headers, body: form }),
  );
}

/** `data` of a success envelope, validated against the route's response schema. */
export async function dataOf<S extends z.ZodType>(
  res: Response,
  schema: S,
): Promise<z.output<S>> {
  const { data } = z.object({ data: z.unknown() }).parse(await res.json());
  return schema.parse(data);
}

/** Preview then commit one CSV; returns the batch id. */
export async function importCsv(
  t: TestApp,
  session: Session,
  kind: ImportKind,
  csv: string,
): Promise<string> {
  const res = await uploadCsv(t, session, kind, csv);
  if (res.status !== 201)
    throw new Error(
      kind + " preview failed: " + res.status + " " + (await res.text()),
    );
  const preview = await dataOf(res, importPreviewSchema);
  const commit = await t.request(
    "POST",
    "/api/imports/" + preview.id + "/commit",
    { as: session, body: { skipErrorRows: false } },
  );
  if (commit.status !== 200)
    throw new Error(
      kind + " commit failed: " + commit.status + " " + (await commit.text()),
    );
  return preview.id;
}
