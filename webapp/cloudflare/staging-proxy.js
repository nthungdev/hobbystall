export default {
  async fetch(request, env) {
    if (!env.STAGING_ORIGIN) {
      return new Response("STAGING_ORIGIN is not configured.", { status: 500 });
    }

    const incoming = new URL(request.url);
    const target = new URL(
      incoming.pathname + incoming.search,
      env.STAGING_ORIGIN,
    );
    const upstreamRequest = new Request(target, request);

    // Cloudflare sends X-Real-IP to an origin in the same zone as CF-Connecting-IP. nginx believes that address only
    // when X-Edge-Secret matches its EDGE_SECRET, so a value sent by the visitor is always removed.
    const visitorIp = request.headers.get("CF-Connecting-IP");
    if (visitorIp) upstreamRequest.headers.set("X-Real-IP", visitorIp);
    upstreamRequest.headers.delete("X-Edge-Secret");
    if (env.EDGE_SECRET) {
      upstreamRequest.headers.set("X-Edge-Secret", env.EDGE_SECRET);
    }

    return fetch(upstreamRequest);
  },
};
