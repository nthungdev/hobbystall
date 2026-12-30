// Writes third-party-notices.txt: the license texts of the packages in the web bundle and the API image.
// The web build ships the file, because browsers download the bundled code. Run `pnpm notices` after a dependency change.
// `pnpm notices --check` fails when the file is out of date.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, "third-party-notices.txt");
const APPS = ["@hobbystall/api", "@hobbystall/web"];
/** Build tools whose own code or styles end up in the web bundle. */
const BUNDLED_TOOLS = ["tailwindcss", "tailwindcss-animate", "vite"];
const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;

const MIT_TERMS = `Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

const SHADCN = {
  id: "shadcn/ui (the components in apps/web/src/components/ui are based on it)",
  license: "MIT",
  text: `MIT License\n\nCopyright (c) 2023 shadcn\n\n${MIT_TERMS}`,
};

function bundledToolFolders() {
  return BUNDLED_TOOLS.map((name) => {
    const folder = path.join(ROOT, "apps/web/node_modules", name);
    if (!existsSync(folder)) {
      console.error(
        `${name} is not installed in apps/web. Run \`pnpm install\` first.`,
      );
      process.exit(1);
    }
    return folder;
  });
}

/** Every installed package that the apps need at run time, by folder. */
function shippedFolders() {
  const folders = new Set(bundledToolFolders());
  const json = execFileSync(
    "pnpm",
    ["list", "-r", "--prod", "--depth", "Infinity", "--json"],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  const visit = (dependencies = {}) => {
    for (const entry of Object.values(dependencies)) {
      const local = entry.version.startsWith("link:");
      if (!local && existsSync(entry.path)) folders.add(entry.path);
      visit(entry.dependencies);
    }
  };
  for (const project of JSON.parse(json))
    if (APPS.includes(project.name)) visit(project.dependencies);
  return folders;
}

/** For the few packages that name a license but do not include its text. */
function declaredLicense({ license, author }) {
  const name = (typeof author === "string" ? author : author?.name)
    ?.replace(/\s*[<(].*$/, "")
    .trim();
  const by = name ? ` Its author is ${name}.` : "";
  const terms =
    license === "MIT"
      ? `\n\n${MIT_TERMS}`
      : license === "Apache-2.0"
        ? "\n\nhttps://www.apache.org/licenses/LICENSE-2.0"
        : "";
  return `The package declares the ${license} license but does not include its text.${by}${terms}`;
}

function readPackage(folder) {
  const manifest = JSON.parse(
    readFileSync(path.join(folder, "package.json"), "utf8"),
  );
  const files = readdirSync(folder)
    .filter((name) => LICENSE_FILE.test(name))
    .sort();
  const text = files
    .map((name) => readFileSync(path.join(folder, name), "utf8"))
    .join("\n\n")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();
  return {
    id: `${manifest.name}@${manifest.version}`,
    license: manifest.license ?? "see the text",
    text: text || declaredLicense(manifest),
  };
}

function render(packages) {
  // Packages often share one text word for word, so each text appears once.
  const byText = new Map();
  for (const item of packages) {
    const group = byText.get(item.text) ?? [];
    group.push(`${item.id} (${item.license})`);
    byText.set(item.text, group);
  }
  const line = "-".repeat(80);
  const sections = [...byText].map(
    ([text, names]) => `${line}\n${names.join("\n")}\n${line}\n\n${text}\n`,
  );
  return `HobbyStall contains the third-party software listed below. Each part keeps its own license.\nMade by scripts/third-party-notices.mjs. Do not edit.\n\n${sections.join("\n")}`;
}

const packages = new Map(
  [...shippedFolders()]
    .map(readPackage)
    .filter((item) => !item.id.startsWith("@types/"))
    .map((item) => [item.id, item]),
);
const sorted = [...packages.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
const content = render([...sorted, SHADCN]);

if (process.argv.includes("--check")) {
  const current = existsSync(OUTPUT) ? readFileSync(OUTPUT, "utf8") : "";
  if (current !== content) {
    console.error(
      "third-party-notices.txt is out of date. Run `pnpm notices` and commit the file.",
    );
    process.exit(1);
  }
} else {
  writeFileSync(OUTPUT, content);
  console.log(`${sorted.length + 1} notices written`);
}
