import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// Runs the root-owned guard from scripts/staging-bot-session.sh (the block between its marker comments)
// in isolation, so it can be checked without root, docker or a Synology host.
const SCRIPT = fileURLToPath(
  new URL("../../../../scripts/staging-bot-session.sh", import.meta.url),
);
const source = readFileSync(SCRIPT, "utf8");
const guard = source.slice(
  source.indexOf("# --- root-owned guard"),
  source.indexOf("# --- end root-owned guard"),
);

const work = mkdtempSync(join(tmpdir(), "staging-bot-guard-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const commandOk = (cmd: string, args: string[]) =>
  spawnSync(cmd, args, { stdio: "ignore" }).status === 0;

// The guard uses GNU `stat -c` (DSM and Linux CI). On macOS, shim it with coreutils' gstat when installed.
const shimDir = join(work, "bin");
let pathPrefix = "";
let statUnavailable = false;
if (!commandOk("stat", ["-c", "%u", "/"])) {
  const gstat = spawnSync("sh", ["-c", "command -v gstat"], {
    encoding: "utf8",
  }).stdout.trim();
  if (gstat) {
    execFileSync("mkdir", ["-p", shimDir]);
    symlinkSync(gstat, join(shimDir, "stat"));
    pathPrefix = `${shimDir}:`;
  } else {
    statUnavailable = true;
  }
}

const harness = join(work, "harness.sh");
writeFileSync(
  harness,
  `set -Eeuo pipefail\ndie() { printf '%s\\n' "$*" >&2; exit 1; }\n${guard}\n"$@"\n`,
);

function runGuard(args: string[], synoacltool = join(work, "no-synoacltool")) {
  const r = spawnSync("bash", [harness, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${pathPrefix}${process.env.PATH}`,
      SYNOACLTOOL: synoacltool,
    },
  });
  return { ok: r.status === 0, stderr: r.stderr };
}

function fakeTool(name: string, body: string) {
  const path = join(work, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

const aclListing = (ace: string) =>
  `printf 'ACL version: 1\\nOwner: [root(user)]\\n---------------------\\n\\t [0] ${ace}\\n'`;
const fakeSynoacltool = (name: string, ace: string) =>
  fakeTool(name, aclListing(ace));

const usrBinIsSafe = commandOk("sh", [
  "-c",
  "test \"$(ls -ldn /usr/bin | awk '{print $3}')\" = 0",
]);

describe.skipIf(statUnavailable)(
  "staging-bot-session.sh root-owned guard",
  () => {
    it("extracts the marked guard block", () => {
      expect(guard).toContain("assert_root_owned_path()");
    });

    it.skipIf(!usrBinIsSafe)(
      "accepts /usr/bin (root-owned, not writable, every parent too)",
      () => {
        expect(runGuard(["assert_root_owned_path", "/usr/bin"])).toEqual({
          ok: true,
          stderr: "",
        });
      },
    );

    it("rejects /tmp (world-writable, or a symlink on macOS)", () => {
      const r = runGuard(["assert_root_owned_path", "/tmp"]);
      expect(r.ok).toBe(false);
      expect(r.stderr).toMatch(/\/tmp/);
    });

    // As root the temp dir would be root-owned, so the owner check cannot apply.
    it.skipIf(process.getuid?.() === 0)(
      "rejects a directory owned by the current user",
      () => {
        const dir = mkdtempSync(join(work, "user-owned-"));
        chmodSync(dir, 0o700);
        const r = runGuard(["assert_root_owned", dir]);
        expect(r.ok).toBe(false);
        expect(r.stderr).toContain("must be root-owned");
      },
    );

    it.skipIf(!usrBinIsSafe)(
      "rejects a path whose Synology ACL grants write",
      () => {
        const tool = fakeSynoacltool(
          "synoacltool-write",
          "user:admin:allow:rwxpdDaARWc--:fd-- (level:0)",
        );
        const r = runGuard(["assert_root_owned", "/usr/bin"], tool);
        expect(r.ok).toBe(false);
        expect(r.stderr).toContain("ACL entry granting write");
      },
    );

    it.skipIf(!usrBinIsSafe)(
      "rejects a write ACE listed before a long output (no SIGPIPE fail-open)",
      () => {
        const tool = fakeTool(
          "synoacltool-long",
          `${aclListing("user:admin:allow:rwxpdDaARWc--:fd-- (level:0)")}\ni=0; while [ $i -lt 20000 ]; do echo " [$i] user:u$i:deny:r-------------:fd-- (level:0)"; i=$((i+1)); done`,
        );
        const r = runGuard(["assert_root_owned", "/usr/bin"], tool);
        expect(r.ok).toBe(false);
        expect(r.stderr).toContain("ACL entry granting write");
      },
    );

    it.skipIf(!usrBinIsSafe)(
      "rejects a path whose ACL cannot be read (fails closed)",
      () => {
        const tool = fakeTool(
          "synoacltool-error",
          "echo 'permission denied' >&2; exit 1",
        );
        const r = runGuard(["assert_root_owned", "/usr/bin"], tool);
        expect(r.ok).toBe(false);
        expect(r.stderr).toContain("cannot read the ACL");
      },
    );

    it.skipIf(!usrBinIsSafe)(
      "accepts a path in Linux mode (no Synology ACL, as DSM reports for /usr/bin)",
      () => {
        const tool = fakeTool(
          "synoacltool-linux",
          `echo "(synoacltool.c, 596)It's Linux mode"; exit 255`,
        );
        expect(runGuard(["assert_root_owned", "/usr/bin"], tool)).toEqual({
          ok: true,
          stderr: "",
        });
      },
    );

    it.skipIf(!usrBinIsSafe)(
      "accepts a path whose Synology ACL grants read only",
      () => {
        const tool = fakeSynoacltool(
          "synoacltool-read",
          "group:users:allow:r-x---a-R-c--:fd-- (level:0)",
        );
        expect(runGuard(["assert_root_owned", "/usr/bin"], tool).ok).toBe(true);
      },
    );
  },
);

const stagingCheck = source.slice(
  source.indexOf("# --- staging check"),
  source.indexOf("# --- end staging check"),
);

describe("staging-bot-session.sh staging check", () => {
  function runCheck(settings: Record<string, string>) {
    const file = join(work, "check.env");
    writeFileSync(
      file,
      Object.entries(settings)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(""),
    );
    const script = join(work, "check.sh");
    writeFileSync(
      script,
      `set -Eeuo pipefail\ndie() { printf '%s\\n' "$*" >&2; exit 1; }\nENV_FILE=$1\n${stagingCheck}\nassert_staging\nprintf '%s' "$PROJECT"\n`,
    );
    const r = spawnSync("bash", [script, file], { encoding: "utf8" });
    return { ok: r.status === 0, project: r.stdout, stderr: r.stderr };
  }
  const APP_ORIGIN = "https://staging.example.com";

  it.each([
    "hobbystall-staging",
    "shop_staging",
    "staging",
    '"hobbystall-staging"',
  ])("accepts the project %s", (project) => {
    expect(
      runCheck({ COMPOSE_PROJECT_NAME: project, APP_ORIGIN }),
    ).toMatchObject({ ok: true, project: project.replaceAll('"', "") });
  });

  it.each(["hobbystall", "", "hobbystall-staging-old", "nostaging"])(
    "refuses the project '%s'",
    (project) => {
      const r = runCheck({ COMPOSE_PROJECT_NAME: project, APP_ORIGIN });
      expect(r.ok).toBe(false);
      expect(r.stderr).toContain("COMPOSE_PROJECT_NAME");
    },
  );

  it("refuses an env file without a project name, because Compose would then use the production one", () => {
    expect(runCheck({ APP_ORIGIN }).ok).toBe(false);
  });

  it("refuses an origin that is not a staging host", () => {
    const r = runCheck({
      COMPOSE_PROJECT_NAME: "hobbystall-staging",
      APP_ORIGIN: "https://shop.example.com",
    });
    expect(r.ok).toBe(false);
    expect(r.stderr).toContain("APP_ORIGIN");
  });
});
