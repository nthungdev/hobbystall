import { Hono } from "hono";
import type { AppEnv } from "../context";
import { ok } from "../lib/http";
import { getThumbnails } from "../services/thumbnails";

/**
 * Readable without a session: nginx asks before it sends a page and reads the header (see default.conf.template). It
 * tells no more than the page's own Content-Security-Policy does.
 */
export const thumbnailsRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const thumbnails = await getThumbnails(c.get("db"));
  if (thumbnails.tcgplayer) c.header("X-Tcgplayer-Pictures", "on");
  return ok(c, thumbnails);
});
