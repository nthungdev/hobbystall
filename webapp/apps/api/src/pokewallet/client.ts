import {
  type Card,
  type CardList,
  cardListSchema,
  cardSchema,
  cardUrl,
  DAILY_QUOTA_MESSAGE,
  errorForStatus,
  HOURLY_QUOTA_MESSAGE,
  hasMarketPrice,
  imageMimeType,
  imageUrl,
  isUserError,
  KEY_MISSING_MESSAGE,
  normalizeCardList,
  normalizeCardResponse,
  normalizeLang,
  normalizeSets,
  type PwSet,
  parseQuota,
  pwSetSchema,
  type Quota,
  SEARCH_LIMIT,
  SET_LIMIT,
  searchUrl,
  setCardsUrl,
  setsUrl,
} from "@hobbystall/shared";
import { z } from "zod";
import type { Db } from "../db/client";
import { priceSnapshots } from "../db/schema";
import { AppError } from "../lib/errors";
import { Singleflight } from "../lib/singleflight";
import type { Logger } from "../logger";
import {
  type CacheKind,
  cacheKey,
  DEFAULT_LANG_SEARCH,
  readCache,
  readSearchWithCard,
  writeCache,
} from "./cache";
import { type KeyConfig, resolveApiKey } from "./key-store";
import { exhaustedQuota, readQuota, storeQuota } from "./quota";

export const UPSTREAM_TIMEOUT_MS = 8000;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const BAD_RESPONSE_MESSAGE = "PokeWallet sent an unexpected response.";
const IMAGE_UNAVAILABLE_MESSAGE = "Image unavailable.";

export interface PwResult<T> {
  data: T;
  /** Served from an expired cache row because upstream failed. */
  stale: boolean;
}

export interface PwImage {
  bytes: Buffer;
  contentType: string;
  stale: boolean;
}

export interface PokewalletClientOptions {
  db: Db;
  baseUrl: string;
  keyConfig: KeyConfig;
  logger: Logger;
  fetch?: typeof fetch;
  now?: () => Date;
}

type Upstream =
  | { ok: true; response: Response }
  | { ok: false; error: AppError; retryable: boolean };

const pwSetsSchema = z.array(pwSetSchema);

/**
 * Server-side PokeWallet access: Postgres cache, quota tracking, per-URL singleflight and stale-on-error.
 * The API key is read per request (env first, then the encrypted setting) and is only ever sent upstream.
 */
export class PokewalletClient {
  private readonly db: Db;
  private readonly baseUrl: string;
  private readonly keyConfig: KeyConfig;
  private readonly logger: Logger;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly listFlights = new Singleflight<PwResult<CardList>>();
  private readonly setFlights = new Singleflight<PwResult<PwSet[]>>();
  private readonly cardFlights = new Singleflight<PwResult<Card>>();
  private readonly imageFlights = new Singleflight<PwImage>();

  constructor(options: PokewalletClientOptions) {
    this.db = options.db;
    this.baseUrl = options.baseUrl;
    this.keyConfig = options.keyConfig;
    this.logger = options.logger;
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  search(
    query: string,
    page: number,
    lang: string,
  ): Promise<PwResult<CardList>> {
    const url = searchUrl(query, page, lang, this.baseUrl);
    return this.cachedJson(
      this.listFlights,
      "search",
      url,
      cardListSchema,
      (json) => normalizeCardList(json, page, SEARCH_LIMIT),
      { cacheExtra: normalizeLang(lang) ? undefined : DEFAULT_LANG_SEARCH },
    );
  }

  setCards(
    setId: string,
    page: number,
    lang: string,
  ): Promise<PwResult<CardList>> {
    const url = setCardsUrl(setId, page, lang, this.baseUrl);
    return this.cachedJson(
      this.listFlights,
      "set_cards",
      url,
      cardListSchema,
      (json) => normalizeCardList(json, page, SET_LIMIT),
    );
  }

  sets(): Promise<PwResult<PwSet[]>> {
    return this.cachedJson(
      this.setFlights,
      "sets",
      setsUrl(this.baseUrl),
      pwSetsSchema,
      normalizeSets,
    );
  }

  card(
    id: string,
    lang: string,
    background = false,
    reuse?: () => Promise<Card | null>,
  ): Promise<PwResult<Card>> {
    return this.cachedJson(
      this.cardFlights,
      "card",
      cardUrl(id, lang, this.baseUrl),
      cardSchema,
      normalizeCardResponse,
      {
        onFresh: (card) => this.snapshotPrices(card, this.now()),
        reservedQuota: background ? 1 : 0,
        reuse,
      },
    );
  }

  /** A card in the default language, taken from a search when no unexpired card is cached. */
  searchedCard(id: string): Promise<PwResult<Card>> {
    return this.card(id, "", false, () => this.cardFromSearch(id));
  }

  /**
   * The card as a fresh search returned it with a price, or null. That search then counts as the card's cache entry, with
   * the search's own age, so it also covers an upstream failure.
   */
  private async cardFromSearch(id: string): Promise<Card | null> {
    const search = await readSearchWithCard(this.db, id, this.now());
    const card = cardListSchema
      .safeParse(search?.body)
      .data?.cards.find((found) => found.id === id);
    if (!(search && card && hasMarketPrice(card))) return null;
    const key = cacheKey(cardUrl(id, "", this.baseUrl));
    await writeCache(
      this.db,
      { key, kind: "card", body: card },
      search.fetchedAt,
    );
    await this.snapshotPrices(card, search.fetchedAt);
    return card;
  }

  async image(id: string): Promise<PwImage> {
    const url = imageUrl(id, this.baseUrl);
    const key = cacheKey(url);
    const cached = await readCache(this.db, key);
    const cachedType = imageMimeType(cached?.contentType);
    const hit: PwImage | null =
      cached?.bytes && cachedType
        ? {
            bytes: cached.bytes,
            contentType: cachedType,
            stale: cached.expiresAt.getTime() <= this.now().getTime(),
          }
        : null;
    if (hit && !hit.stale) return hit;
    return this.imageFlights.run(key, async () => {
      const upstream = await this.request(url);
      if (!upstream.ok) {
        if (upstream.retryable && hit) return hit;
        throw upstream.error;
      }
      const contentType = imageMimeType(
        upstream.response.headers.get("content-type"),
      );
      const declared = Number(
        upstream.response.headers.get("content-length") ?? "0",
      );
      if (!contentType || declared > MAX_IMAGE_BYTES) {
        await upstream.response.body?.cancel();
        throw new AppError("POKEWALLET_UPSTREAM", IMAGE_UNAVAILABLE_MESSAGE);
      }
      const bytes = Buffer.from(await upstream.response.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES)
        throw new AppError("POKEWALLET_UPSTREAM", IMAGE_UNAVAILABLE_MESSAGE);
      await writeCache(
        this.db,
        { key, kind: "image", bytes, contentType },
        this.now(),
      );
      return { bytes, contentType, stale: false };
    });
  }

  /** Last recorded quota as `{hour, day}`, or null when unknown. */
  async quota(): Promise<Quota | null> {
    const stored = await readQuota(this.db);
    return stored.hour === null && stored.day === null
      ? null
      : { hour: stored.hour, day: stored.day };
  }

  private async parseAndNormalize<T>(
    response: Response,
    kind: CacheKind,
    normalize: (json: unknown) => T,
  ): Promise<T> {
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new AppError("POKEWALLET_UPSTREAM", BAD_RESPONSE_MESSAGE);
    }
    try {
      return normalize(json);
    } catch (error) {
      if (!isUserError(error)) throw error;
      // Disambiguation and "Card not found." come back as user errors from the shared normalizers.
      throw new AppError(
        kind === "card" ? "NOT_FOUND" : "VALIDATION_ERROR",
        error.message,
      );
    }
  }

  private async cachedJson<T>(
    flights: Singleflight<PwResult<T>>,
    kind: CacheKind,
    url: string,
    schema: z.ZodType<T>,
    normalize: (json: unknown) => T,
    options: {
      onFresh?: (data: T) => Promise<void>;
      reservedQuota?: number;
      /** Stored beside the data; the schema drops it on the way out. */
      cacheExtra?: Record<string, unknown>;
      /** Data already at hand that saves the upstream call. It runs inside the flight and does its own cache write. */
      reuse?: () => Promise<T | null>;
    } = {},
  ): Promise<PwResult<T>> {
    const key = cacheKey(url);
    const cached = await readCache(this.db, key);
    const parsed = cached ? schema.safeParse(cached.body) : null;
    const staleData = parsed?.success ? parsed.data : null;
    if (
      cached &&
      staleData !== null &&
      cached.expiresAt.getTime() > this.now().getTime()
    )
      return { data: staleData, stale: false };

    return flights.run(key, async () => {
      const reused = await options.reuse?.();
      if (reused) return { data: reused, stale: false };
      const upstream = await this.request(url, options.reservedQuota);
      if (!upstream.ok) {
        if (upstream.retryable && staleData !== null)
          return { data: staleData, stale: true };
        throw upstream.error;
      }
      const data = await this.parseAndNormalize(
        upstream.response,
        kind,
        normalize,
      );
      const { cacheExtra, onFresh } = options;
      const body = cacheExtra ? { ...data, ...cacheExtra } : data;
      await writeCache(this.db, { key, kind, body }, this.now());
      if (onFresh) await onFresh(data);
      return { data, stale: false };
    });
  }

  private quotaBlockError(
    stored: Awaited<ReturnType<typeof readQuota>>,
    reservedQuota: number,
  ): Upstream | null {
    const exhausted = exhaustedQuota(stored, this.now());
    const quotaFresh =
      !!stored.updatedAt &&
      this.now().getTime() - stored.updatedAt.getTime() < 3_600_000;
    const hourReserved = stored.hour !== null && stored.hour <= reservedQuota;
    const dayReserved = stored.day !== null && stored.day <= reservedQuota;
    if (!(exhausted || (quotaFresh && (hourReserved || dayReserved)))) {
      return null;
    }
    const message =
      exhausted === "day" || dayReserved
        ? DAILY_QUOTA_MESSAGE
        : HOURLY_QUOTA_MESSAGE;
    return {
      ok: false,
      retryable: true,
      error: new AppError("POKEWALLET_QUOTA", message),
    };
  }

  private upstreamErrorResult(
    url: string,
    status: number,
    message: string,
  ): Upstream {
    // The path tells a missing picture (/images/…) from a missing card; the search text in the query stays out of the log.
    this.logger.warn(
      { status, path: new URL(url).pathname },
      "pokewallet upstream error",
    );
    if (status === 429)
      return {
        ok: false,
        retryable: true,
        error: new AppError("POKEWALLET_QUOTA", message),
      };
    if (status >= 500)
      return {
        ok: false,
        retryable: true,
        error: new AppError("POKEWALLET_UPSTREAM", message),
      };
    if (status === 404)
      return {
        ok: false,
        retryable: false,
        error: new AppError("NOT_FOUND", message),
      };
    return {
      ok: false,
      retryable: false,
      error: new AppError("POKEWALLET_UPSTREAM", message),
    };
  }

  /** One upstream GET with quota bookkeeping; never throws for HTTP or network failures. */
  private async request(url: string, reservedQuota = 0): Promise<Upstream> {
    const apiKey = await resolveApiKey(this.db, this.keyConfig);
    if (!apiKey)
      return {
        ok: false,
        retryable: false,
        error: new AppError("POKEWALLET_KEY_MISSING", KEY_MISSING_MESSAGE),
      };

    const stored = await readQuota(this.db);
    const blocked = this.quotaBlockError(stored, reservedQuota);
    if (blocked) return blocked;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { "X-API-Key": apiKey, Accept: "application/json" },
        // Never forward the API key header to a redirect target.
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "pokewallet fetch failed",
      );
      return {
        ok: false,
        retryable: true,
        error: new AppError("POKEWALLET_UPSTREAM", errorForStatus(0)),
      };
    }

    const quota = parseQuota(response.headers);
    if (quota) await storeQuota(this.db, quota, this.now());
    if (response.status === 200) return { ok: true, response };

    await response.body?.cancel();
    const message = errorForStatus(
      response.status,
      response.headers.get("retry-after"),
      quota ?? stored,
    );
    return this.upstreamErrorResult(url, response.status, message);
  }

  private async snapshotPrices(card: Card, fetchedAt: Date): Promise<void> {
    const prices = card.tcgplayer?.prices ?? [];
    if (!prices.length) return;
    await this.db.insert(priceSnapshots).values(
      prices.map((price) => ({
        pokewalletCardId: card.id,
        variant: price.variant,
        market: price.market,
        low: price.low,
        mid: price.mid,
        high: price.high,
        directLow: price.directLow,
        priceUpdatedAt: parseUpstreamTimestamp(price.updatedAt),
        fetchedAt,
      })),
    );
  }
}

/** PokeWallet timestamps omit the zone ("2025-12-27T05:14:43.451818"); they are UTC. */
export function parseUpstreamTimestamp(value: string): Date | null {
  if (!value) return null;
  const text = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : value + "Z";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}
