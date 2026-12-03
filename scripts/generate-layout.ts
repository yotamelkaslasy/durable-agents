/**
 * generate-layout.ts
 *
 * Regenerates the README.md "# Layout" block from the workspace manifests: the
 * apps/* and packages/* members and each package's one-line purpose from its
 * README (falling back to the manifest description). The block lives between
 * the <!-- layout:start --> and <!-- layout:end --> markers; everything between
 * them is rewritten. This keeps the package inventory from drifting out of
 * sync with the tree, the same way the codebase-memory and Vite+ blocks are
 * tool-managed.
 *
 * Usage: tsx scripts/generate-layout.ts
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const README = join(ROOT, "README.md");
const START = "<!-- layout:start -->";
const END = "<!-- layout:end -->";

const APP_DESCRIPTIONS: Record<string, string> = {
  backend: "Node host, Chord WebSocket",
  web: "React Router app, Chord client",
};

function purpose(dir: string, name: string): string {
  const readme = join(ROOT, dir, name, "README.md");
  if (existsSync(readme)) {
    const lines = readFileSync(readme, "utf8").split("\n");
    let i = 0;
    while (i < lines.length && (lines[i]!.trim() === "" || lines[i]!.startsWith("# "))) i += 1;
    if (i < lines.length) {
      let text = lines[i]!.trim();
      if (text.endsWith(".")) text = text.slice(0, -1);
      if (text.length > 78) text = text.slice(0, 78) + "…";
      return text;
    }
  }
  const manifest = JSON.parse(readFileSync(join(ROOT, dir, name, "package.json"), "utf8")) as {
    description?: string;
  };
  return manifest.description ?? "";
}

function membersOf(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir))
    .filter((d) => existsSync(join(ROOT, dir, d, "package.json")))
    .sort();
}

const members: Array<{ label: string; purpose: string }> = [];
for (const app of Object.keys(APP_DESCRIPTIONS)) {
  members.push({ label: `apps/${app}`, purpose: APP_DESCRIPTIONS[app]! });
}
for (const pkg of membersOf("packages")) {
  members.push({ label: `packages/${pkg}`, purpose: purpose("packages", pkg) });
}

const width = Math.max(...members.map((m) => m.label.length));
const block = ["```text", ...members.map((m) => `${m.label.padEnd(width + 2)}${m.purpose}`), "```"];

const section = [
  "## Layout",
  "",
  START,
  ...block,
  END,
  "",
  "Where new behavior goes: [docs/architecture.md](docs/architecture.md). The member list above is",
  "generated from the workspace manifests by `pnpm generate-layout`.",
].join("\n");

let readme = readFileSync(README, "utf8");
if (readme.includes(START)) {
  const s = readme.indexOf(START);
  const e = readme.indexOf(END);
  readme = readme.slice(0, s) + section + readme.slice(e + END.length);
} else {
  const s = readme.indexOf("## Layout");
  const next = readme.indexOf("\n## ", s + 1);
  readme = readme.slice(0, s) + section + (next >= 0 ? readme.slice(next) : "");
}
writeFileSync(README, readme);
console.log(`regenerated README.md layout: ${members.length} members`);
