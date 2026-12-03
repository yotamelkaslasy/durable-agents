import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  DA_DARK_THEME_ATTRIBUTE,
  DA_STATIC_TOKEN_PREFIX,
  DA_TOKEN_PREFIX,
  LITERAL_COLOUR,
  applyThemeAttribute,
} from "./index.ts";

const here = dirname(fileURLToPath(import.meta.url));

function sheet(name: string): string {
  return readFileSync(join(here, name), "utf8");
}

const tokens = sheet("tokens.css");
/** The generated per-flavor palette layer; it declares tier 1 for the flavors. */
const flavorSheet = sheet("themes/catppuccin.css");
const focus = sheet("focus.css");
const motion = sheet("motion.css");
const index = sheet("index.css");
const utilities = sheet("utilities.css");

/** Declared (not referenced) custom properties with the given prefix. */
function declarations(css: string, prefix: string): string[] {
  return [...css.matchAll(new RegExp(`^\\s*(${prefix}[a-z0-9-]+)\\s*:`, "gm"))].map(
    (match) => match[1] as string,
  );
}

/** `--da-x: var(--da-static-x)` pairs, i.e. the semantic tier. */
function aliasTargets(css: string): Map<string, string> {
  const targets = new Map<string, string>();
  const pattern = new RegExp(
    `^\\s*(${DA_TOKEN_PREFIX}[a-z0-9-]+)\\s*:\\s*var\\((${DA_STATIC_TOKEN_PREFIX}[a-z0-9-]+)\\)`,
    "gm",
  );
  for (const match of css.matchAll(pattern)) targets.set(match[1] as string, match[2] as string);
  return targets;
}

const darkSelector = `html[${DA_DARK_THEME_ATTRIBUTE}]`;
const darkStart = tokens.indexOf(darkSelector);
const lightBlock = tokens.slice(0, darkStart);
const darkBlock = tokens.slice(darkStart);

describe("token sheet", () => {
  it("declares the dark block once, on the shared html attribute", () => {
    expect(darkStart).toBeGreaterThan(-1);
    expect(tokens.match(new RegExp(darkSelector.replace(/[[\]]/g, "\\$&"), "g"))).toHaveLength(1);
  });

  it("aliases every raw colour in the semantic tier and nothing else", () => {
    // Tier 1 is split by THEME-7: the generated layer declares the palette per
    // flavor, this sheet declares the twelve unflavored base statics. An alias
    // may target either, and a target declared in neither is a broken alias.
    const statics = new Set([
      ...declarations(lightBlock, DA_STATIC_TOKEN_PREFIX),
      ...declarations(flavorSheet, DA_STATIC_TOKEN_PREFIX),
    ]);
    const aliases = aliasTargets(lightBlock);
    expect(aliases.size).toBeGreaterThan(20);

    for (const [alias, target] of aliases) {
      expect(statics.has(target), `${alias} points at an undeclared raw token`).toBe(true);
    }
    // The reverse direction: every raw colour has an alias, so a feature never
    // reaches into tier 1. `--da-static-radius` is geometry, not colour.
    const aliased = new Set(aliases.values());
    for (const name of statics) {
      if (name === `${DA_STATIC_TOKEN_PREFIX}radius`) continue;
      expect(aliased.has(name), `${name} has no semantic alias`).toBe(true);
    }
  });

  it("restates every mode-dependent base constant for dark and keeps the dark block to tier 1", () => {
    const light = declarations(lightBlock, DA_STATIC_TOKEN_PREFIX).filter(
      (name) =>
        name !== `${DA_STATIC_TOKEN_PREFIX}radius` &&
        !name.startsWith(`${DA_STATIC_TOKEN_PREFIX}elevation`),
    );
    // The elevation statics are per-element by design (upstream 03 §1.5): declared
    // once on body, body * beside their aliases, never restated in a mode block.
    const dark = declarations(darkBlock, DA_STATIC_TOKEN_PREFIX);
    expect(new Set(dark).size).toBe(dark.length);
    expect([...light].sort()).toEqual([...dark].sort());

    // Aliases are declared once as `var()` references, so dark must not restate
    // them; a restated alias is a second place for the two modes to disagree.
    const darkAliases = [...aliasTargets(darkBlock).keys()];
    expect(darkAliases).toEqual([]);
  });

  it("keeps the palette out of this sheet: no static here is one a flavor declares", () => {
    const flavored = new Set(declarations(flavorSheet, DA_STATIC_TOKEN_PREFIX));
    const overlap = [...new Set(declarations(tokens, DA_STATIC_TOKEN_PREFIX))].filter((name) =>
      flavored.has(name),
    );
    expect(overlap).toEqual([]);
  });

  it("declares color-scheme once per mode, so native chrome follows the sheet", () => {
    expect(lightBlock).toMatch(/^\s*color-scheme:\s*light;/m);
    expect(darkBlock).toMatch(/^\s*color-scheme:\s*dark;/m);
    expect(tokens.match(/^\s*color-scheme:/gm)).toHaveLength(2);
  });

  it("keeps literal colours inside the token sheet and only on raw declarations", () => {
    expect(tokens).toMatch(LITERAL_COLOUR);
    for (const [number, line] of tokens.split("\n").entries()) {
      if (!LITERAL_COLOUR.test(line)) continue;
      expect(line, `tokens.css:${number + 1} must be a --da-static-* declaration`).toMatch(
        /^\s*--da-static-[a-z0-9-]+\s*:/,
      );
    }
    for (const [name, css] of Object.entries({
      "focus.css": focus,
      "motion.css": motion,
      "index.css": index,
      "utilities.css": utilities,
    })) {
      expect(css, `${name} must consume aliases, not literals`).not.toMatch(LITERAL_COLOUR);
    }
  });

  it("paints the document from the alias tier", () => {
    expect(tokens).toContain("background: var(--da-background)");
    expect(tokens).toContain("color: var(--da-foreground)");
  });

  it("keeps the reduced-motion query in one file", () => {
    // One media query, not one mention: the sheet's comment names it too.
    expect(motion.match(/@media\s*\(prefers-reduced-motion/g)).toHaveLength(1);
    expect(focus).not.toContain("@media");
    expect(index).not.toContain("prefers-reduced-motion");
  });

  it("imports every sheet from one entry point", () => {
    expect(index).toMatch(/['"]\.\/tokens\.css['"]/);
    expect(index).toMatch(/['"]\.\/focus\.css['"]/);
    expect(index).toMatch(/['"]\.\/motion\.css['"]/);
    expect(index).toMatch(/['"]\.\/utilities\.css['"]/);
  });
});

describe("applyThemeAttribute", () => {
  const host = () => {
    const attributes = new Map<string, string>();
    return {
      attributes,
      setAttribute: (name: string, value: string) => void attributes.set(name, value),
      removeAttribute: (name: string) => void attributes.delete(name),
    };
  };

  it("sets the attribute for dark and clears it otherwise", () => {
    const element = host();
    applyThemeAttribute(element, "dark");
    expect(element.attributes.get(DA_DARK_THEME_ATTRIBUTE)).toBe("");
    applyThemeAttribute(element, "light");
    expect(element.attributes.has(DA_DARK_THEME_ATTRIBUTE)).toBe(false);
  });
});
