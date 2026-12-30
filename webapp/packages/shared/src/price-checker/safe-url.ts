const SAFE_LINK_HOSTS: readonly string[] = ["tcgplayer.com"];

/** True for https URLs on an allowed marketplace host without characters that could break out of an attribute. */
export function isSafeHttpsUrl(url: unknown): url is string {
  if (
    typeof url !== "string" ||
    url.length > 2048 ||
    !/^https:\/\/[^\s"'<>\\]+$/i.test(url)
  )
    return false;
  // Host ends at the first '/', '?' or '#'; reject userinfo ('@') and explicit ports.
  const host = (url.slice(8).split(/[/?#]/)[0] ?? "").toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) return false;
  return SAFE_LINK_HOSTS.some(
    (allowed) =>
      host === allowed || host.slice(-(allowed.length + 1)) === "." + allowed,
  );
}
