// Fails when a tracked file, or a file or folder name, contains a word that must not be committed, such as a customer
// name or an internal hostname. Upper and lower case count as the same, and a match inside a longer word counts too.
//
// The words are never in the repo. Without any, the check is skipped. Set them in one of these places, or in both:
//   CI:                the environment variable FORBIDDEN_WORDS, with commas between the words
//   On your computer:  git config --add check.forbiddenWord <word>   (once per word, holds for every worktree)
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import path from "node:path";

// A Git hook sets GIT_DIR and similar variables, which would make Git take the current folder as the root.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !key.startsWith("GIT_") || key.startsWith("GIT_CONFIG"),
  ),
);
const git = (args, cwd) =>
  execFileSync("git", args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "ignore"],
  });

function configuredWords() {
  let local = "";
  try {
    local = git(["config", "--get-all", "check.forbiddenWord"]);
  } catch {
    // None set, or not a Git checkout.
  }
  return [
    ...(process.env.FORBIDDEN_WORDS ?? "").split(/[,\n]/),
    ...local.split("\n"),
  ]
    .map((word) => word.trim().toLowerCase())
    .filter(Boolean);
}

/** A link counts by its target. A submodule folder has no content of its own. */
function contentOf(file) {
  const stats = lstatSync(file, { throwIfNoEntry: false });
  if (stats?.isSymbolicLink()) return readlinkSync(file);
  return stats?.isFile() ? readFileSync(file, "utf8") : "";
}

const words = [...new Set(configuredWords())];
if (words.length === 0) {
  console.log("skipped: no forbidden words are set");
  process.exit(0);
}

const root = git(["rev-parse", "--show-toplevel"]).trim();
const files = git(["ls-files", "-z"], root).split("\0").filter(Boolean);
// The output can end up in a public log, so it never shows a word.
const anyWord = new RegExp(
  words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "gi",
);
const mask = (text) => text.replace(anyWord, "***");

const problems = [];
for (const file of files) {
  const has = (text) => {
    const lower = text.toLowerCase();
    return words.some((word) => lower.includes(word));
  };
  if (has(file)) problems.push(`${mask(file)}: in the path`);
  const content = contentOf(path.join(root, file));
  if (!has(content)) continue;
  content.split("\n").forEach((line, index) => {
    if (has(line)) problems.push(`${mask(file)}:${index + 1}`);
  });
}

if (problems.length > 0) {
  console.error(
    `Forbidden words found in ${problems.length} place(s):\n  ${problems.join("\n  ")}`,
  );
  process.exit(1);
}
console.log(`ok: ${files.length} files hold no forbidden word`);
