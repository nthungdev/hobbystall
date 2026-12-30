export interface MockCall {
  url: URL;
  apiKey: string | null;
  redirect: RequestInit["redirect"];
}

export type MockReply = (url: URL) => Response | Promise<Response>;

export const MOCK_BASE_URL = "http://pokewallet.test";
export const MOCK_QUOTA_HEADERS = {
  "X-RateLimit-Remaining-Hour": "97",
  "X-RateLimit-Remaining-Day": "990",
};

export function rawCard(
  id = "pk-meowth-062",
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    card_info: {
      name: "Meowth ex",
      set_name: "Pokemon Card 151",
      set_code: "SV2a",
      set_id: "23237",
      card_number: "062/088",
      rarity: "Double Rare",
      card_type: "Pokemon",
      variants: ["Holofoil"],
    },
    tcgplayer: {
      url: "https://www.tcgplayer.com/product/1",
      prices: [
        {
          sub_type_name: "Holofoil",
          market_price: 2.5,
          low_price: 1,
          mid_price: 2,
          high_price: 5,
          direct_low_price: null,
          updated_at: "2025-12-27T05:14:43.451818",
        },
      ],
    },
    ...overrides,
  };
}

export function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = MOCK_QUOTA_HEADERS,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

// 1×1 transparent PNG.
export const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function defaultReply(url: URL): Response {
  const path = url.pathname;
  if (path === "/search") {
    return json({
      results: [rawCard()],
      pagination: {
        page: Number(url.searchParams.get("page") ?? 1),
        total: 1,
        total_pages: 1,
      },
    });
  }
  if (path === "/sets") {
    return json({
      data: [
        {
          set_id: "23237",
          name: "Pokemon Card 151",
          set_code: "SV2a",
          language: "ja",
          release_date: "16th June, 2023",
          card_count: 165,
        },
        {
          set_id: "100",
          name: "Old Set",
          set_code: "OLD",
          language: "en",
          release_date: "2001-01-01",
          card_count: 10,
        },
      ],
    });
  }
  if (/^\/sets\/\d+$/.test(path))
    return json({
      cards: [rawCard()],
      pagination: { page: 1, total: 1, total_pages: 1 },
    });
  const card = /^\/cards\/([A-Za-z0-9_-]+)$/.exec(path);
  if (card) return json(rawCard(card[1]));
  if (/^\/images\//.test(path))
    return new Response(PNG_BYTES, {
      status: 200,
      headers: { "Content-Type": "image/png", ...MOCK_QUOTA_HEADERS },
    });
  return json({ error: "not found" }, 404);
}

/** In-process PokeWallet stand-in that records every call (URL, API key, redirect mode). */
export class PokewalletMock {
  readonly calls: MockCall[] = [];
  private readonly overrides: { path: RegExp; reply: MockReply }[] = [];

  readonly fetch: typeof fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(
      input instanceof Request ? input.url : input.toString(),
    );
    const headers = new Headers(init?.headers);
    this.calls.push({
      url,
      apiKey: headers.get("x-api-key"),
      redirect: init?.redirect,
    });
    const override = this.overrides.find((o) => o.path.test(url.pathname));
    return override ? override.reply(url) : defaultReply(url);
  };

  /** Replaces the reply for matching paths until `reset()`; later calls win. */
  on(path: RegExp, reply: MockReply): this {
    this.overrides.unshift({ path, reply });
    return this;
  }

  count(path?: RegExp): number {
    return path
      ? this.calls.filter((c) => path.test(c.url.pathname)).length
      : this.calls.length;
  }

  reset(): void {
    this.calls.length = 0;
    this.overrides.length = 0;
  }
}
