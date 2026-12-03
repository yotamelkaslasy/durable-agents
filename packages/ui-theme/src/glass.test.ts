import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

const here = dirname(fileURLToPath(import.meta.url));
const GLASS = readFileSync(join(here, "glass.css"), "utf8");
const TOKENS = readFileSync(join(here, "tokens.css"), "utf8");

describe("the glass layer (07 §5, P6)", () => {
  it("rebinds tokens only — no literal colours outside a var() reference, no app class names", () => {
    for (const line of GLASS.split("\n")) {
      const trimmed = line.trim();
      if (/^#[0-9a-f]{3,8}/i.test(trimmed) || /rgba?\(/.test(trimmed)) {
        expect(trimmed, "glass.css:" + line).toMatch(
          /^(--da-glass|--da-menu|--da-input-major|--da-surface-1|--da-elevation|text-shadow)/,
        );
      }
    }
    expect(GLASS).not.toMatch(/\.(?:composer|panel|menu-button)/);
  });

  it("keeps the rim reachable: the stroke default is inherited, never on body * (THEME-F1)", () => {
    // The rebind at html[data-da-glass] is inherited; a direct declaration on the element
    // beats it whatever its specificity, so the default must not sit on `body, body *`.
    const perElement = /^body,\nbody \* \{([\s\S]*?)\n\}/m.exec(TOKENS)?.[1] ?? "";
    expect(perElement, "the body, body * recipe block").toContain("--da-static-elevation-soft");
    expect(perElement).not.toMatch(/^\s*--da-elevation-stroke-color\s*:/m);
    expect(TOKENS).toMatch(
      /^:root \{\n {2}--da-elevation-stroke-color: var\(--da-border-l3\);\n\}/m,
    );
    // One declaration only: a second one anywhere could reintroduce the shadowing.
    expect(TOKENS.match(/^\s*--da-elevation-stroke-color\s*:/gm)).toHaveLength(1);
    expect(GLASS).toMatch(
      /^html\[data-da-glass\] \{\n(?:.*\n)*? {2}--da-elevation-stroke-color: var\(--da-glass-rim\);/m,
    );
  });

  it("reduced transparency renders ZERO blur: the only backdrop-filter is the none override", () => {
    const reduced = GLASS.slice(GLASS.indexOf("@media (prefers-reduced-transparency"));
    expect(reduced).toContain("backdrop-filter: none !important");
    expect(reduced.match(/backdrop-filter: blur/g)).toBeNull();
    expect(reduced).toContain("--da-menu-blur: none");
  });

  it("carries the focus-ring override and the selection ink exactly once", () => {
    expect(GLASS.match(/:focus-visible/g)).toHaveLength(1);
    expect(GLASS.match(/::selection/g)).toHaveLength(1);
  });

  it("never raises a long scrolling list: no backdrop-filter outside the token rebind", () => {
    const outsideReduced = GLASS.slice(0, GLASS.indexOf("@media (prefers-reduced-transparency"));
    expect(outsideReduced).not.toMatch(/backdrop-filter:\s*blur/);
  });
});
