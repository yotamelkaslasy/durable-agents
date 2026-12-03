import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * The package boundary: `@durable-agents/ui-primitives` renders its own glyphs (`src/icons`) and
 * reaches for no icon library. `.oxlintrc.json` bans the same import for the editor and the lint
 * job; this walk is the one that covers the whole tree at any depth, whatever the linter's config
 * says. The reference keeps the same spec (`icon-boundary.test.ts`).
 */

const here = dirname(fileURLToPath(import.meta.url));
// Spelled in parts so this file is not its own offender when the walk reaches it.
const BANNED = ["lucide", "react"].join("-");
const IMPORT = new RegExp(`(?:from\\s*|require\\(\\s*|import\\(\\s*)['"]${BANNED}(?:/[^'"]*)?['"]`);

function walk(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist") continue;
    const absolute = join(dir, entry);
    if (statSync(absolute).isDirectory()) walk(absolute, found);
    else if (/\.(?:ts|tsx)$/.test(entry)) found.push(absolute);
  }
  return found;
}

describe("icon-library boundary", () => {
  it("finds no import of a retired icon package at any depth under src", () => {
    const files = walk(join(here, ".."));
    const depths = new Set(files.map((file) => relative(join(here, ".."), file).split("/").length));
    // The walk must recurse: `markdown/` sits one directory down from `src/`.
    expect(
      [...depths].some((depth) => depth > 1),
      "the walk must recurse past one directory",
    ).toBe(true);
    expect(files.length).toBeGreaterThan(30);

    const offenders = files
      .filter((file) => IMPORT.test(readFileSync(file, "utf8")))
      .map((file) => relative(join(here, ".."), file));
    expect(offenders).toEqual([]);
  });

  it("would catch every import shape if one were injected", () => {
    expect(IMPORT.test(`import { Check } from '${BANNED}'`)).toBe(true);
    expect(IMPORT.test(`import { Check } from '${BANNED}/icons/check'`)).toBe(true);
    expect(IMPORT.test(`const { Check } = require('${BANNED}')`)).toBe(true);
    expect(IMPORT.test(`const icons = await import('${BANNED}')`)).toBe(true);
    expect(IMPORT.test(`import { IconCheckRegular } from './icons/index.ts'`)).toBe(false);
    expect(IMPORT.test(`import type { IconProps } from './icons/props.ts'`)).toBe(false);
  });
});
