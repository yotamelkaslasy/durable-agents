import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * The geometry contract for hairlines: a consumer sheet never writes a literal
 * `0.5px` border, divider or outline; it reads `var(--da-hairline)`. Only the
 * token sheet owns a literal `0.5px` — its per-element elevation stroke recipes
 * on `body, body *` are shadow strokes, not borders, and stay raw.
 *
 * The scanner reads the source sheets as text and flags a `0.5px` on any
 * declaration line outside the token sheet; comments may still name the
 * measurement.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../../..");
const TOKEN_SHEET = "packages/ui-theme/src/tokens.css";

function walk(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "build") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

function sourceSheets(): string[] {
  const directories = [
    ...readdirSync(join(repoRoot, "packages"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(repoRoot, "packages", entry.name, "src")),
    join(repoRoot, "apps/web/app"),
  ];
  const sheets: string[] = [];
  for (const directory of directories) {
    for (const file of walk(directory)) {
      if (file.endsWith(".css")) sheets.push(relative(repoRoot, file));
    }
  }
  return sheets.sort();
}

const sheets = sourceSheets();

/** Declaration lines (not comments) that carry a literal 0.5px. */
function hairlineLiterals(css: string): string[] {
  return css
    .split("\n")
    .filter((line) => line.includes("0.5px"))
    .filter((line) => {
      const trimmed = line.trim();
      return !(trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("//"));
    });
}

describe("hairline scanner", () => {
  it("scans every source sheet, not an empty set", () => {
    expect(sheets.length).toBeGreaterThan(100);
    expect(sheets).toContain(TOKEN_SHEET);
    expect(sheets).toContain("apps/web/app/styles/preflight.css");
  });

  it("declares the hairline token and its device-pixel ratio input", () => {
    const tokens = readFileSync(join(repoRoot, TOKEN_SHEET), "utf8");
    expect(tokens).toMatch(/^\s*--da-dpr:\s*1;$/m);
    expect(tokens).toMatch(/^\s*--da-hairline:\s*calc\(1px \/ var\(--da-dpr\)\);$/m);
  });

  it("keeps literal 0.5px out of every sheet but the token sheet", () => {
    for (const file of sheets) {
      if (file === TOKEN_SHEET) continue;
      const css = readFileSync(join(repoRoot, file), "utf8");
      const literals = hairlineLiterals(css);
      expect(literals, `${file} writes a literal 0.5px`).toEqual([]);
    }
  });
});
