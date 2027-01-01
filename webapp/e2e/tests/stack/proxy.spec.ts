import { randomUUID } from "node:crypto";
import {
  type APIRequestContext,
  request as playwrightRequest,
} from "@playwright/test";
import stagingProxy from "../../../cloudflare/staging-proxy.js";
import { compose, docker, expect, mintSession, sql, test } from "./fixtures";

const EDGE_SECRET = "e2e-edge-secret"; // docker-compose.e2e.yml
const VISITOR = "203.0.113.9";
const FORGED = "198.51.100.66";

/** Runs `use` against a throwaway copy of the web container with other settings. */
async function withWebContainer(
  settings: Record<string, string>,
  use: (origin: string) => Promise<void>,
): Promise<void> {
  const container = compose([
    ...["run", "-d", "--rm", "--no-deps"],
    ...Object.entries(settings).flatMap(([key, value]) => [
      "-e",
      `${key}=${value}`,
    ]),
    ...["--publish", "127.0.0.1::8080", "web"],
  ])
    .split("\n")
    .at(-1) as string;
  try {
    const origin = `http://${docker(["port", container, "8080/tcp"])}`;
    await expect
      .poll(() =>
        fetch(`${origin}/healthz`).then(
          (r) => r.status,
          () => 0,
        ),
      )
      .toBe(200);
    await use(origin);
  } finally {
    docker(["stop", container]);
  }
}

/** Saves a product through `send` and returns the address its audit row recorded. */
async function recordedIp(
  send: (path: string, init: RequestInit) => Promise<{ status: number }>,
  headers: Record<string, string>,
): Promise<string> {
  const name = `Zz${randomUUID()}`;
  const response = await send("/api/products", {
    method: "POST",
    body: JSON.stringify({ name }),
    headers: {
      Cookie: `hobbystall_sid=${mintSession("editor").token}`,
      "X-HobbyStall-CSRF": "1",
      "Content-Type": "application/json",
      ...headers,
    },
  });
  expect(response.status).toBe(201);
  return sql(
    `select host(ip) from audit_log where action = 'product.create' and after->>'name' = '${name}'`,
  );
}

test.describe("the address in the audit log", () => {
  let direct: (path: string, init: RequestInit) => Promise<Response>;
  /** The address nginx sees for a request without any proxy header. */
  let peer: string;
  test.beforeEach(async ({ baseURL }) => {
    direct = (path, init) => fetch(new URL(path, baseURL), init);
    peer = await recordedIp(direct, {});
  });

  test("is the visitor's for requests that Cloudflare marked", async () => {
    for (const visitor of [VISITOR, "2001:db8::42"])
      expect(
        await recordedIp(direct, {
          "X-Edge-Secret": EDGE_SECRET,
          "CF-Connecting-IP": visitor,
          "X-Forwarded-For": `${FORGED}, ${visitor}`,
        }),
      ).toBe(visitor);
  });

  test("cannot be forged on the published port", async () => {
    const forged = {
      "CF-Connecting-IP": FORGED,
      "X-Forwarded-For": FORGED,
      "X-Real-IP": FORGED,
      "True-Client-IP": FORGED,
      Forwarded: `for=${FORGED}`,
    };
    for (const secret of [undefined, "", "wrong", `${EDGE_SECRET}x`, "set:"])
      expect(
        await recordedIp(direct, {
          ...forged,
          ...(secret === undefined ? {} : { "X-Edge-Secret": secret }),
        }),
        `secret ${secret}`,
      ).toBe(peer);
  });

  test("falls back to the peer when the marked address is not an address", async () => {
    for (const value of ["", "not-an-ip", `${FORGED}, ${VISITOR}`])
      expect(
        await recordedIp(direct, {
          "X-Edge-Secret": EDGE_SECRET,
          "CF-Connecting-IP": value,
        }),
        value,
      ).toBe(peer);
  });

  test("is the visitor's through the staging Worker, whatever the visitor sends", async ({
    baseURL,
  }) => {
    const through =
      (env: Record<string, string>) => (path: string, init: RequestInit) =>
        stagingProxy.fetch(
          new Request(new URL(path, "https://staging.example"), init),
          { STAGING_ORIGIN: baseURL, ...env },
        );
    expect(
      await recordedIp(through({ EDGE_SECRET }), {
        "CF-Connecting-IP": VISITOR,
        "X-Edge-Secret": "guess",
      }),
    ).toBe(VISITOR);
    // Without the setting the Worker must not pass on what the visitor sent.
    expect(
      await recordedIp(through({}), {
        "CF-Connecting-IP": FORGED,
        "X-Edge-Secret": EDGE_SECRET,
      }),
    ).toBe(peer);
  });

  test("trusts no header when EDGE_SECRET is not set", async () => {
    await withWebContainer({ EDGE_SECRET: "" }, async (origin) => {
      const unset = (path: string, init: RequestInit) =>
        fetch(new URL(path, origin), init);
      for (const secret of ["", "unset", EDGE_SECRET])
        expect(
          await recordedIp(unset, {
            "CF-Connecting-IP": FORGED,
            "X-Edge-Secret": secret,
          }),
          `secret "${secret}"`,
        ).not.toBe(FORGED);
    });
  });
});

test.describe("the HTTPS rule", () => {
  /** A page, a file that exists, a missing one, an API answer and an API error. */
  const rules = async (origin: string) => {
    const html = await (await fetch(origin)).text();
    const script = html.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(script).toBeTruthy();
    const paths = ["/", script!, "/assets/gone.js", "/api/healthz", "/api/no"];
    return Promise.all(
      paths.map(async (path) =>
        (await fetch(new URL(path, origin))).headers.get(
          "strict-transport-security",
        ),
      ),
    );
  };

  test("is not sent without HSTS", async ({ baseURL }) => {
    expect(await rules(baseURL!)).toEqual([null, null, null, null, null]);
  });

  test("is sent once with every answer when HSTS is set", async () => {
    const HSTS = "max-age=15552000; includeSubDomains";
    await withWebContainer({ HSTS }, async (origin) => {
      expect(await rules(origin)).toEqual([HSTS, HSTS, HSTS, HSTS, HSTS]);
    });
  });

  test("the web container starts with blank settings", async () => {
    await withWebContainer({ API_UPSTREAM: "", HSTS: "" }, async (origin) => {
      expect(await rules(origin)).toEqual([null, null, null, null, null]);
      expect((await fetch(new URL("/api/healthz", origin))).status).toBe(200);
    });
  });
});

const SECURITY_HEADERS = [
  "content-security-policy",
  "x-content-type-options",
  "referrer-policy",
  "x-frame-options",
  "strict-transport-security",
];

test("the page carries each security header once, the same as other files", async ({
  api,
}) => {
  const HSTS = "max-age=15552000";
  await withWebContainer({ HSTS }, async (origin) => {
    /** Every value sent for each security header, so that a header sent twice shows. */
    const headersOf = async (path: string) => {
      const request = await playwrightRequest.newContext();
      const response = await request.get(new URL(path, origin).href);
      const sent = response.headersArray();
      await request.dispose();
      return Object.fromEntries(
        SECURITY_HEADERS.map((name) => [
          name,
          sent.filter((h) => h.name.toLowerCase() === name).map((h) => h.value),
        ]),
      );
    };
    // A file that `location /` serves, with the headers that the page's own location repeats.
    const file = await headersOf("/third-party-notices.txt");
    for (const name of SECURITY_HEADERS)
      expect(file[name], name).toHaveLength(1);
    const pages = ["/", "/prices", "/index.html", "/settings/integrations"];
    for (const path of pages) expect(await headersOf(path), path).toEqual(file);

    await api.send("PUT", "/settings/thumbnails", { tcgplayer: true });
    try {
      const policy = file["content-security-policy"]![0]!.replace(
        "img-src 'self' data:",
        "img-src 'self' data: https://tcgplayer-cdn.tcgplayer.com",
      );
      for (const path of pages)
        expect(await headersOf(path), path).toEqual({
          ...file,
          "content-security-policy": [policy],
        });
    } finally {
      await api.send("PUT", "/settings/thumbnails", { tcgplayer: false });
    }
  });
});

test("the page is served with its usual policy when the API does not answer", async () => {
  await withWebContainer(
    { API_UPSTREAM: "http://127.0.0.1:9" },
    async (origin) => {
      const page = await fetch(new URL("/prices", origin));
      expect(page.status).toBe(200);
      expect(page.headers.get("content-security-policy")).toContain(
        "img-src 'self' data:;",
      );
    },
  );
});

test.describe("caching of /assets/", () => {
  const cacheControl = async (request: APIRequestContext, path: string) => {
    const response = await request.get(path);
    return [response.status(), response.headers()["cache-control"]];
  };

  test("a missing file is not cached, a found one is for a year", async ({
    request,
  }) => {
    const [script] =
      (await (await request.get("/")).text()).match(/\/assets\/[^"]+\.js/) ??
      [];
    expect(script).toBeTruthy();
    expect(await cacheControl(request, script as string)).toEqual([
      200,
      "public, max-age=31536000, immutable",
    ]);
    const { etag } = (await request.get(script as string)).headers();
    const revalidated = await request.get(script as string, {
      headers: { "If-None-Match": etag as string },
    });
    expect(revalidated.status()).toBe(304);
    expect(revalidated.headers()["cache-control"]).toContain("immutable");
    expect(await cacheControl(request, "/assets/gone-1a2b3c4d.js")).toEqual([
      404,
      "no-store",
    ]);
  });

  test("a file that comes back after a rollback loads in the same browser", async ({
    page,
  }) => {
    const name = `e2e-${randomUUID()}.js`;
    const load = () =>
      page.evaluate(
        (path) =>
          import(path).then(
            () => "loaded",
            () => "failed",
          ),
        `/assets/${name}`,
      );
    await page.goto("/login");
    expect(await load()).toBe("failed");
    const file = `/usr/share/nginx/html/assets/${name}`;
    const web = (command: string) =>
      compose(["exec", "-T", "-u", "root", "web", "sh", "-c", command]);
    web(`echo 'export default 1' > ${file}`);
    try {
      await page.reload();
      expect(await load()).toBe("loaded");
    } finally {
      web(`rm ${file}`);
    }
  });
});
