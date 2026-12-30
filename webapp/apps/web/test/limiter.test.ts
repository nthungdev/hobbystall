import { describe, expect, it } from "vitest";
import { createLimiter } from "@/lib/limiter";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Releases one running task, then starts a new one `depth` microtasks later. */
async function peakWithLateCaller(depth: number): Promise<number> {
  const limited = createLimiter(2);
  let running = 0;
  let peak = 0;
  const releases: (() => void)[] = [];
  const task = () =>
    limited(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => releases.push(resolve));
      running -= 1;
    });
  const all = [task(), task(), task()];
  await tick();
  releases.shift()!();
  let chain = Promise.resolve();
  for (let i = 0; i < depth; i++) chain = chain.then(() => undefined);
  await chain.then(() => {
    all.push(task());
  });
  for (let i = 0; i < 10; i++) {
    await tick();
    releases.shift()?.();
  }
  await Promise.all(all);
  return peak;
}

describe("createLimiter", () => {
  it("never runs more than the cap, even for a caller arriving while a released slot is handed over", async () => {
    for (let depth = 0; depth <= 8; depth++)
      expect(
        await peakWithLateCaller(depth),
        `caller at microtask depth ${depth}`,
      ).toBe(2);
  });

  it("frees the slot when a task throws", async () => {
    const limited = createLimiter(1);
    await expect(
      limited(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(limited(async () => "ok")).resolves.toBe("ok");
  });
});
