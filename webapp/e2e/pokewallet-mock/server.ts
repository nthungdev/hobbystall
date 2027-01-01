// PokeWallet API stand-in for e2e runs: GET /search, /sets, /sets/:id, /cards/:id, /images/:id plus
// X-RateLimit-Remaining-* headers. GET /__calls returns per-path call counts; POST /__reset clears them.
// Special inputs: search q "__429" answers 429, set id "0" answers a set-code disambiguation. Search q "testmon" finds
// 250 generated cards, which is more than one page.
import { readFileSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

interface RawCard {
  id: string;
  card_info: {
    name: string;
    card_number: string;
    set_name: string;
    set_code: string;
    set_id: string;
  };
}

interface RawSet {
  set_id: string;
}

interface Fixtures {
  sets: RawSet[];
  cards: RawCard[];
}

const PORT = Number(process.env.PORT ?? 4010);
const HOUR_LIMIT = 100;
const DAY_LIMIT = 1000;
const fixtures: Fixtures = JSON.parse(
  readFileSync(new URL("./fixtures.json", import.meta.url), "utf8"),
);
const MANY_CARDS: RawCard[] = Array.from({ length: 250 }, (_, i) => {
  const number = String(i + 1).padStart(3, "0");
  return {
    id: `pk-e2e-testmon-${number}`,
    card_info: {
      name: `Testmon ${number}`,
      card_number: `${number}/250`,
      set_name: "Paging Test",
      set_code: "PAGE",
      set_id: "90001",
    },
    tcgplayer: {
      url: `https://www.tcgplayer.com/product/${800_000 + i}`,
      prices: [],
    },
  };
});
const cards = [...fixtures.cards, ...MANY_CARDS];
// 1×1 transparent PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

let calls: Record<string, number> = {};
let served = 0;

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(json),
  });
  res.end(json);
}

function rateLimitHeaders(res: ServerResponse): void {
  served++;
  res.setHeader("X-RateLimit-Limit-Hour", String(HOUR_LIMIT));
  res.setHeader(
    "X-RateLimit-Remaining-Hour",
    String(Math.max(HOUR_LIMIT - served, 0)),
  );
  res.setHeader("X-RateLimit-Limit-Day", String(DAY_LIMIT));
  res.setHeader(
    "X-RateLimit-Remaining-Day",
    String(Math.max(DAY_LIMIT - served, 0)),
  );
}

function paged<T>(
  items: readonly T[],
  url: URL,
  defaultLimit: number,
): { page: T[]; pageNo: number; limit: number; totalPages: number } {
  const limit = Math.min(
    Math.max(Number(url.searchParams.get("limit")) || defaultLimit, 1),
    200,
  );
  const pageNo = Math.max(Number(url.searchParams.get("page")) || 1, 1);
  return {
    page: items.slice((pageNo - 1) * limit, pageNo * limit),
    pageNo,
    limit,
    totalPages: Math.max(Math.ceil(items.length / limit), 1),
  };
}

function matches(card: RawCard, query: string): boolean {
  const info = card.card_info;
  const haystack =
    `${info.name} ${info.card_number} ${info.set_name} ${info.set_code}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

function handleSearch(url: URL, res: ServerResponse): void {
  const query = (url.searchParams.get("q") ?? "").trim();
  if (query === "__429") {
    send(res, 429, { error: "Rate limit exceeded" });
    return;
  }
  const hits = cards.filter((card) => matches(card, query));
  const { page, pageNo, limit, totalPages } = paged(hits, url, 100);
  send(res, 200, {
    query,
    results: page,
    pagination: {
      page: pageNo,
      limit,
      total: hits.length,
      total_pages: totalPages,
    },
    metadata: {},
  });
}

function handleSet(id: string, res: ServerResponse): void {
  if (id === "0") {
    send(res, 200, {
      disambiguation: true,
      message: "Multiple sets match",
      matches: fixtures.sets,
      total: fixtures.sets.length,
    });
    return;
  }
  const set = fixtures.sets.find((s) => s.set_id === id);
  if (!set) {
    send(res, 404, { error: "Set not found" });
    return;
  }
  send(res, 200, {
    success: true,
    set,
    cards: fixtures.cards.filter((card) => card.card_info.set_id === id),
  });
}

function handleCard(id: string, res: ServerResponse): void {
  const card = cards.find((c) => c.id === id);
  if (card) send(res, 200, card);
  else send(res, 404, { error: "Card not found" });
}

function handleImage(id: string, res: ServerResponse): void {
  if (!cards.some((c) => c.id === id)) {
    send(res, 404, { error: "Image not found" });
    return;
  }
  res.writeHead(200, {
    "Content-Type": "image/png",
    "Content-Length": PNG.length,
  });
  res.end(PNG);
}

function handleControlRoute(
  path: string,
  method: string | undefined,
  res: ServerResponse,
): boolean {
  if (path === "/healthz") {
    send(res, 200, { ok: true });
    return true;
  }
  if (path === "/__calls") {
    send(res, 200, calls);
    return true;
  }
  if (path === "/__reset" && method === "POST") {
    calls = {};
    served = 0;
    send(res, 200, { ok: true });
    return true;
  }
  return false;
}

function dispatchApiRoute(path: string, url: URL, res: ServerResponse): void {
  if (path === "/search") {
    handleSearch(url, res);
    return;
  }
  if (path === "/sets") {
    send(res, 200, {
      success: true,
      data: fixtures.sets,
      total: fixtures.sets.length,
    });
    return;
  }
  const setMatch = /^\/sets\/([^/]+)$/.exec(path);
  if (setMatch) {
    handleSet(decodeURIComponent(setMatch[1] ?? ""), res);
    return;
  }
  const cardMatch = /^\/cards\/([^/]+)$/.exec(path);
  if (cardMatch) {
    handleCard(decodeURIComponent(cardMatch[1] ?? ""), res);
    return;
  }
  const imageMatch = /^\/images\/([^/]+)$/.exec(path);
  if (imageMatch) {
    handleImage(decodeURIComponent(imageMatch[1] ?? ""), res);
    return;
  }
  send(res, 404, { error: "Not found" });
}

function route(req: IncomingMessage, res: ServerResponse): void {
  const url = new URL(req.url ?? "/", "http://mock");
  const path = url.pathname;
  if (handleControlRoute(path, req.method, res)) return;

  calls[path] = (calls[path] ?? 0) + 1;
  if (req.method !== "GET") {
    send(res, 405, { error: "Method not allowed" });
    return;
  }
  if (!req.headers["x-api-key"]) {
    send(res, 401, { error: "Missing API key" });
    return;
  }
  rateLimitHeaders(res);
  dispatchApiRoute(path, url, res);
}

const server = createServer(route);
server.listen(PORT, () => {
  console.log(`pokewallet-mock listening on :${PORT}`);
});
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => server.close(() => process.exit(0)));
