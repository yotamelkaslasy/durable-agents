import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import catppuccinFrappe from "@shikijs/themes/catppuccin-frappe";
import catppuccinLatte from "@shikijs/themes/catppuccin-latte";
import {
  CATPPUCCIN_COLOR_REPLACEMENTS,
  StreamingHighlightSession,
  highlightToHtml,
} from "./shiki-runtime.ts";

type BundledTheme = typeof catppuccinFrappe;

/**
 * The flavor sheet is the palette owner, and this test-only read is what keeps its named
 * colors and the bundled theme's rule map from drifting. It is not a package import.
 */
const SHEET = readFileSync(
  join(import.meta.dirname, "../../../ui-theme/src/themes/catppuccin.css"),
  "utf8",
);

function rulesOf(theme: BundledTheme) {
  // Shiki's registration adds a scope-less default rule (foreground/background) to the
  // theme object it is given; the authored rule map is the scoped rules.
  return (theme.tokenColors ?? []).filter((rule) => rule.scope !== undefined);
}

function shape(theme: BundledTheme): Array<{ scope: unknown; fontStyle: string | null }> {
  return rulesOf(theme).map((rule) => ({
    scope: rule.scope,
    fontStyle: rule.settings.fontStyle ?? null,
  }));
}

/** `--shiki-<name>: #hex` declarations in one flavor block, keyed by name. */
function paletteOf(block: string): Map<string, string> {
  const palette = new Map<string, string>();
  for (const match of block.matchAll(/--shiki-([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6});/g)) {
    const [, name = "", value = ""] = match;
    if (name !== "" && value !== "") palette.set(name, value.toLowerCase());
  }
  return palette;
}

function invert(palette: ReadonlyMap<string, string>): Map<string, string> {
  return new Map([...palette].map(([name, value]) => [value, name]));
}

const frappeStart = SHEET.indexOf("html[data-da-theme='catppuccin-frappe']");
const latteStart = SHEET.indexOf("html[data-da-theme='catppuccin-latte']");

describe("the bundled Catppuccin theme", () => {
  it("keeps the two flavors structurally identical and named", () => {
    expect(catppuccinFrappe.name).toBe("catppuccin-frappe");
    expect(rulesOf(catppuccinFrappe)).toHaveLength(197);
    expect(rulesOf(catppuccinLatte)).toHaveLength(197);
    expect(shape(catppuccinLatte)).toEqual(shape(catppuccinFrappe));
  });

  it("maps every foreground color to a flavor-sheet palette variable", () => {
    for (const rule of rulesOf(catppuccinFrappe)) {
      const color = rule.settings.foreground?.toLowerCase();
      if (color === undefined) continue;
      expect(CATPPUCCIN_COLOR_REPLACEMENTS[color], color).toMatch(/^var\(--shiki-[a-z0-9]+\)$/);
    }
    expect(CATPPUCCIN_COLOR_REPLACEMENTS["#303446"]).toBe("var(--shiki-background)");
    expect(CATPPUCCIN_COLOR_REPLACEMENTS["#c6d0f5"]).toBe("var(--shiki-foreground)");
  });

  it("names the same palette color in both flavors and in the sheet", () => {
    expect(frappeStart).toBeGreaterThan(-1);
    expect(latteStart).toBeGreaterThan(frappeStart);

    const frappe = paletteOf(SHEET.slice(frappeStart, latteStart));
    const latte = paletteOf(SHEET.slice(latteStart));
    const frappeByColor = invert(frappe);
    const latteByColor = invert(latte);
    const frappeRules = rulesOf(catppuccinFrappe);
    const latteRules = rulesOf(catppuccinLatte);

    expect(frappe.get("foreground")).toBe(
      catppuccinFrappe.colors?.["editor.foreground"]?.toLowerCase(),
    );
    expect(latte.get("foreground")).toBe(
      catppuccinLatte.colors?.["editor.foreground"]?.toLowerCase(),
    );

    for (const [index, rule] of frappeRules.entries()) {
      const frappeColor = rule.settings.foreground?.toLowerCase();
      const latteColor = latteRules[index]?.settings.foreground?.toLowerCase();
      if (frappeColor === undefined && latteColor === undefined) continue;
      const frappeName = frappeColor === undefined ? undefined : frappeByColor.get(frappeColor);
      const latteName = latteColor === undefined ? undefined : latteByColor.get(latteColor);
      expect(
        frappeName,
        `rule ${index}: Frappé color ${frappeColor} is not in the sheet`,
      ).toBeDefined();
      expect(
        latteName,
        `rule ${index}: Latté color ${latteColor} is not in the sheet`,
      ).toBeDefined();
      expect(frappeName, `rule ${index}: the flavors name different palette colors`).toBe(
        latteName,
      );
    }
  });

  it("paints settled markup through the flavor palette and keeps font styles", () => {
    const html = highlightToHtml("const answer: number = 42 // note", "typescript");

    expect(html).toBeDefined();
    const markup = html ?? "";
    expect(markup).toContain('class="shiki catppuccin-frappe"');
    expect(markup).toContain("--shiki-mauve");
    expect(markup).toContain("font-style:italic");
    expect(markup).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("paints streaming spans through the same palette", () => {
    const session = new StreamingHighlightSession();
    const frame = session.updateFrame("const answer = 42", "typescript");
    const colors = (frame?.tail ?? []).flatMap((line) =>
      line.map((span) => String(span.style.color)),
    );

    expect(colors.some((color) => color.startsWith("var(--shiki-"))).toBe(true);
  });
});
