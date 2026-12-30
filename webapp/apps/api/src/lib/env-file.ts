import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Parses simple dotenv lines (KEY=VAL, export KEY="VAL") into a key-value record.
 * Used as a fallback when `process.loadEnvFile` is unavailable.
 */
export function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const stripped = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIdx = stripped.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = stripped.slice(0, eqIdx).trim();
    let val = stripped.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

/**
 * Collects candidate directories by walking upwards from starting directories.
 */
function getCandidateDirs(startDir?: string): string[] {
  const dirs: string[] = [];
  const addDir = (dir: string): void => {
    const resolved = path.resolve(dir);
    if (!dirs.includes(resolved)) dirs.push(resolved);
  };

  const walkUp = (from: string): void => {
    let current = path.resolve(from);
    while (true) {
      addDir(current);
      if (existsSync(path.join(current, ".git"))) break;
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  };

  if (startDir) walkUp(startDir);
  walkUp(process.cwd());

  try {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    walkUp(moduleDir);
  } catch {
    // Ignore URL resolution errors in non-standard environments
  }

  // Also include any 'webapp' subdirectories if walking from workspace root
  for (const dir of [...dirs]) {
    const subWebapp = path.join(dir, "webapp");
    if (existsSync(subWebapp)) addDir(subWebapp);
  }

  return dirs;
}

function isReadableFile(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Discovers candidate .env files in order of precedence:
 * - More specific directory first (cwd/app dir before monorepo root)
 * - Within a directory: .env.local -> .env.<mode>.local -> .env.<mode> -> .env
 */
export function findEnvFiles(startDir?: string): string[] {
  const dirs = getCandidateDirs(startDir);
  const mode = process.env.NODE_ENV || "development";
  const names = [".env.local", `.env.${mode}.local`, `.env.${mode}`, ".env"];

  const found: string[] = [];
  for (const dir of dirs) {
    for (const name of names) {
      const filePath = path.join(dir, name);
      if (!found.includes(filePath) && isReadableFile(filePath)) {
        found.push(filePath);
      }
    }
  }
  return found;
}

/**
 * Loads .env files into process.env without overwriting already-set environment variables.
 * Returns the list of loaded file paths.
 */
export function loadEnvFiles(options?: { cwd?: string }): string[] {
  const files = findEnvFiles(options?.cwd);
  const loaded: string[] = [];

  for (const file of files) {
    try {
      if (typeof process.loadEnvFile === "function") {
        process.loadEnvFile(file);
      } else {
        const parsed = parseEnvContent(readFileSync(file, "utf-8"));
        for (const [key, value] of Object.entries(parsed)) {
          if (process.env[key] === undefined) {
            process.env[key] = value;
          }
        }
      }
      loaded.push(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        // eslint-disable-next-line no-console
        console.warn(
          `[env] Warning: failed to parse ${file}:`,
          (error as Error).message,
        );
      }
    }
  }

  return loaded;
}
