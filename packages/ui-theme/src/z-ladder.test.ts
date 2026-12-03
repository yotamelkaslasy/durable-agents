import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * The stacking order (CSS-2). The numbers live in `tokens.css`; this test is the order's
 * contract: the product's spine, the three pairs the ladder changed, the two roles that
 * deliberately stay low, and the rungs the floating surfaces actually ride.
 */
const tokens = readFileSync(join(import.meta.dirname, "tokens.css"), "utf8");

function rung(token: string): number {
  const match = new RegExp(`${token}:\\s*(-?\\d+);`).exec(tokens);
  if (match === null) throw new Error(`missing ladder rung ${token}`);
  return Number(match[1]);
}

const ORDER = [
  "--da-z-behind",
  "--da-z-local",
  "--da-z-local-raised",
  "--da-z-local-top",
  "--da-z-sticky",
  "--da-z-edge",
  "--da-z-surface",
  "--da-z-surface-raised",
  "--da-z-panel",
  "--da-z-header",
  "--da-z-overlay",
  "--da-z-popover",
  "--da-z-float",
  "--da-z-menu",
  "--da-z-tooltip",
  "--da-z-toast",
] as const;

/** A sibling package's sheet, read as text: the rung a role rides is the assertion. */
function sheet(path: string): string {
  return readFileSync(join(import.meta.dirname, "../../ui-primitives/src", path), "utf8");
}

function layerOf(css: string, selector: string): string | undefined {
  return new RegExp(`\\${selector}\\s*\\{[^}]*z-index:\\s*([^;]+);`).exec(css)?.[1]?.trim();
}

describe("the z ladder", () => {
  it("is strictly ascending with every rung declared once", () => {
    const values = ORDER.map(rung);
    for (let index = 1; index < values.length; index += 1) {
      expect(values[index]).toBeGreaterThan(values[index - 1] as number);
    }
  });

  it("holds the product's spine: surface/overlay < popover < menu < tooltip < toast", () => {
    expect(rung("--da-z-surface")).toBeLessThan(rung("--da-z-overlay"));
    expect(rung("--da-z-overlay")).toBeLessThan(rung("--da-z-popover"));
    expect(rung("--da-z-popover")).toBeLessThan(rung("--da-z-menu"));
    expect(rung("--da-z-menu")).toBeLessThan(rung("--da-z-tooltip"));
    expect(rung("--da-z-tooltip")).toBeLessThan(rung("--da-z-toast"));
  });

  it("keeps the two roles that deliberately stay low", () => {
    // The chat width handle rides beside the rail; a drag lane must not cover it.
    expect(rung("--da-z-edge")).toBeLessThan(rung("--da-z-surface"));
    // A floating dock pane must not cover an open menu.
    expect(rung("--da-z-float")).toBeLessThan(rung("--da-z-menu"));
  });

  it("puts the tooltip positioner on the tooltip rung", () => {
    expect(layerOf(sheet("tooltip.module.css"), ".positioner")).toBe("var(--da-z-tooltip)");
  });
});
