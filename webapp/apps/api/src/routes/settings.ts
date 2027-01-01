import {
  putPokewalletKeyRequestSchema,
  thumbnailsSchema,
} from "@hobbystall/shared";
import { Hono } from "hono";
import { type AppContext, type AppEnv, serviceCtx } from "../context";
import { ok, parseJson } from "../lib/http";
import { requireRole } from "../middleware/require-role";
import type { KeyConfig } from "../pokewallet/key-store";
import {
  getSettings,
  removePokewalletKey,
  setPokewalletKey,
} from "../services/settings";
import { saveThumbnails } from "../services/thumbnails";

function keyConfig(c: AppContext): KeyConfig {
  const { env } = c.get("app");
  return {
    envKey: env.POKEWALLET_API_KEY,
    encryptionKey: env.SETTINGS_ENCRYPTION_KEY,
  };
}

export const settingsRoutes = new Hono<AppEnv>()
  .use(requireRole("admin"))
  .get("/", async (c) => ok(c, await getSettings(c.get("db"), keyConfig(c))))
  .put("/pokewallet-key", async (c) => {
    const body = await parseJson(c, putPokewalletKeyRequestSchema);
    return ok(
      c,
      await setPokewalletKey(
        c.get("db"),
        body.apiKey,
        keyConfig(c),
        serviceCtx(c),
      ),
    );
  })
  .put("/thumbnails", async (c) => {
    const body = await parseJson(c, thumbnailsSchema);
    return ok(c, await saveThumbnails(c.get("db"), body, serviceCtx(c)));
  })
  .delete("/pokewallet-key", async (c) =>
    ok(c, await removePokewalletKey(c.get("db"), keyConfig(c), serviceCtx(c))),
  );
