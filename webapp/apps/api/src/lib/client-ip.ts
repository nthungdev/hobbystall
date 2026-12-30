import { isIP } from "node:net";

/** A well-formed IPv4/IPv6 address (zone id dropped), else null. Only these reach the inet columns. */
export function validIp(value: string | null | undefined): string | null {
  const text = value?.trim().replace(/%.*$/, "");
  return text && isIP(text) ? text : null;
}

/**
 * The client address `hops` trusted proxies in front of the API saw. Each proxy appends its peer, so the
 * entry `hops` from the right is the first one a client could not forge; entries left of it are client-sent.
 */
export function forwardedClientIp(
  header: string | undefined,
  hops: number,
): string | null {
  if (!header) return null;
  const entries = header
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (entries.length === 0) return null;
  return validIp(entries[Math.max(0, entries.length - hops)]);
}

function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase();
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if (
      a === undefined ||
      b === undefined ||
      c === undefined ||
      d === undefined
    )
      return null;
    text =
      text.slice(0, v4.index) +
      ((a << 8) | b).toString(16) +
      ":" +
      ((c << 8) | d).toString(16);
  }
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill =
    tail === undefined
      ? []
      : Array<string>(8 - left.length - right.length).fill("0");
  const groups = [...left, ...fill, ...right].map((g) => parseInt(g, 16));
  return groups.length === 8 &&
    groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff)
    ? groups
    : null;
}

/**
 * Rate-limit key for a client address. One IPv6 subscriber usually controls a whole /64, so IPv6 is
 * bucketed by that prefix; IPv4-mapped IPv6 counts as the IPv4 address.
 */
export function rateLimitBucket(ip: string | null): string {
  if (ip === null) return "unknown";
  if (isIP(ip) !== 6) return ip;
  const groups = ipv6Groups(ip);
  if (!groups) return ip;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0xffff &&
    g6 !== undefined &&
    g7 !== undefined
  ) {
    return [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff].join(".");
  }
  return (
    groups
      .slice(0, 4)
      .map((g) => g.toString(16))
      .join(":") + "::/64"
  );
}
