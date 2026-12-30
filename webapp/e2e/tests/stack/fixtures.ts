import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  type APIRequestContext,
  type BrowserContext,
  test as base,
  expect,
  type Page,
} from "@playwright/test";

/**
 * Signed-in tests against the real API and database of the local compose stack. Google sign-in cannot run here, so a
 * session is written to the stack's own database, as scripts/staging-bot-session.sh does on staging.
 * COMPOSE_PROJECT_NAME picks the stack; it must be a throwaway one.
 */
export type Role = "admin" | "editor" | "viewer";

const WEBAPP_DIR = fileURLToPath(new URL("../../../", import.meta.url));

export function docker(args: string[], input?: string): string {
  return execFileSync("docker", args, {
    cwd: WEBAPP_DIR,
    input,
    stdio: ["pipe", "pipe", "pipe"],
  })
    .toString()
    .trim();
}

export function compose(args: string[], input?: string): string {
  return docker(
    [
      "compose",
      "-f",
      "docker-compose.yml",
      "-f",
      "docker-compose.e2e.yml",
      ...args,
    ],
    input,
  );
}

/** Only the e2e override runs the PokeWallet mock, so a stack without it is not a test stack. */
function requireTestStack(): void {
  const running = compose(["ps", "--status", "running", "--services"]);
  if (!running.split("\n").includes("pokewallet-mock"))
    throw new Error(
      "The pokewallet-mock service is not running. These tests write to the database, so they only run against the e2e stack.",
    );
}

const TEST_EMAIL_DOMAIN = "e2e.example.invalid";

/** Every database people use has their accounts, so psql stops here unless all accounts came from these tests. */
const REQUIRE_TEST_DATABASE = `do $$ begin
  if exists (select 1 from users where email not like '%@${TEST_EMAIL_DOMAIN}') then
    raise exception 'This database has accounts that the e2e tests did not create. Nothing was written. Use a new e2e stack.';
  end if;
end $$;
`;

export function sql(statement: string): string {
  requireTestStack();
  return compose(
    [
      "exec",
      "-T",
      "db",
      "sh",
      "-c",
      'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qAtX -v ON_ERROR_STOP=1',
    ],
    REQUIRE_TEST_DATABASE + statement,
  );
}

/** Creates a user of `role` with a live session and returns the cookie token. */
export function mintSession(role: Role): { token: string; name: string } {
  const token = randomUUID();
  const name = `E2E ${role} ${token.slice(0, 8)}`;
  const hash = createHash("sha256").update(token).digest("hex");
  sql(`with u as (
      insert into users (email, display_name, role)
      values ('${token}@${TEST_EMAIL_DOMAIN}', '${name}', '${role}') returning id)
    insert into sessions (id, user_id, expires_at)
    select '${hash}', id, now() + interval '1 day' from u;`);
  return { token, name };
}

/** Signs in every page of `context` with a minted session. */
export async function signIn(
  context: BrowserContext,
  token: string,
  baseURL = "http://localhost:8080",
): Promise<void> {
  await context.addCookies([
    {
      name: "hobbystall_sid",
      value: token,
      url: baseURL,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
}

export interface Api {
  get<T>(path: string): Promise<T>;
  send<T>(
    method: "POST" | "PATCH" | "PUT" | "DELETE",
    path: string,
    body?: unknown,
  ): Promise<T>;
}

function apiFor(request: APIRequestContext, token: string): Api {
  const call = async <T>(method: string, path: string, body?: unknown) => {
    const response = await request.fetch(`/api${path}`, {
      method,
      data: body,
      headers: { Cookie: `hobbystall_sid=${token}`, "X-HobbyStall-CSRF": "1" },
    });
    expect(
      response.ok(),
      `${method} ${path}: ${response.status()} ${await response.text()}`,
    ).toBe(true);
    return ((await response.json()) as { data: T }).data;
  };
  return {
    get: (path) => call("GET", path),
    send: (method, path, body) => call(method, path, body),
  };
}

interface StackFixtures {
  role: Role;
  session: { token: string; name: string };
  /** Calls the API as an admin, to set up data. */
  api: Api;
  /** A name no other test uses. */
  tag: string;
}

export const test = base.extend<StackFixtures, { apiToken: string }>({
  apiToken: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright needs a destructured first argument.
    async ({}, use) => {
      await use(mintSession("admin").token);
    },
    { scope: "worker" },
  ],
  role: ["admin", { option: true }],
  session: async ({ role }, use) => {
    await use(mintSession(role));
  },
  // biome-ignore lint/correctness/noEmptyPattern: Playwright needs a destructured first argument.
  tag: async ({}, use) => {
    await use(`Zz${randomUUID().slice(0, 8)}`);
  },
  api: async ({ playwright, baseURL, apiToken }, use) => {
    const request = await playwright.request.newContext({ baseURL });
    await use(apiFor(request, apiToken));
    await request.dispose();
  },
  context: async ({ context, session, baseURL }, use) => {
    await signIn(context, session.token, baseURL);
    await use(context);
  },
});

export { expect };

export interface SavedTransaction {
  transaction: { id: string; product: { id: string } };
}

export function buy(
  api: Api,
  name: string,
  quantity: number,
  unitPrice: number,
  extra: Record<string, unknown> = {},
): Promise<SavedTransaction> {
  return api.send("POST", "/transactions", {
    type: "BUY",
    date: "2026-11-07",
    product: { name },
    quantity,
    unitPrice,
    ...extra,
  });
}

/** Chooses `name` in a combobox that searches the catalog, or adds it when it is new. */
export async function pickOption(page: Page, label: string, name: string) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.keyboard.type(name);
  await page
    .getByRole("option", { name: new RegExp(name) })
    .first()
    .click();
}
