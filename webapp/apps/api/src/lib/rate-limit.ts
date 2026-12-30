export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
  now?: () => number;
}

/** In-process sliding-window limiter (per key). Fine for one API replica; state resets on restart. */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private lastPrune: number;

  constructor(options: RateLimiterOptions) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.now = options.now ?? Date.now;
    this.lastPrune = this.now();
  }

  /** Records a hit; false when the key is over the limit. */
  consume(key: string): boolean {
    const now = this.now();
    // Keys can be client-chosen (emails), so idle ones are swept once per window instead of waiting for maintenance.
    if (now - this.lastPrune >= this.windowMs) this.prune();
    const recent = (this.hits.get(key) ?? []).filter(
      (t) => now - t < this.windowMs,
    );
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  /** Drops keys with no hits inside the window. */
  prune(): void {
    const now = this.now();
    this.lastPrune = now;
    for (const [key, times] of this.hits) {
      if (times.every((t) => now - t >= this.windowMs)) this.hits.delete(key);
    }
  }

  reset(): void {
    this.hits.clear();
  }

  get size(): number {
    return this.hits.size;
  }
}

export const POKEWALLET_USER_RATE_LIMIT: RateLimiterOptions = {
  limit: 60,
  windowMs: 60_000,
};

/** Every in-process limiter the app uses; maintenance prunes them all. */
export interface RateLimiters {
  /** PokeWallet proxy calls per signed-in user. */
  pokewallet: RateLimiter;
}

export function createRateLimiters(
  overrides: Partial<Record<keyof RateLimiters, RateLimiterOptions>> = {},
): RateLimiters {
  return {
    pokewallet: new RateLimiter(
      overrides.pokewallet ?? POKEWALLET_USER_RATE_LIMIT,
    ),
  };
}

export function allLimiters(limiters: RateLimiters): RateLimiter[] {
  return [limiters.pokewallet];
}
