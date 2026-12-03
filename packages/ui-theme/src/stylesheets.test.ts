import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * Focus, motion, and entry-point contract. jsdom cannot verify CSS, so these
 * specs read the sheets as text — enough to catch the migration regressions the
 * plan names (a second reduced-motion block, a local radius, a loose literal).
 */

const here = dirname(fileURLToPath(import.meta.url));

function sheet(name: string): string {
  return readFileSync(join(here, name), "utf8");
}

const tokens = sheet("tokens.css");
const focus = sheet("focus.css");
const motion = sheet("motion.css");
const index = sheet("index.css");

/** Files a feature stylesheet would copy a literal length into. */
const consumerSheets = { "focus.css": focus, "motion.css": motion, "index.css": index };

const DURATIONS = [
  "--da-transition-duration",
  "--da-transition-duration-fast",
  "--da-transition-duration-slow",
];

function reduceBlock(css: string): string {
  const start = css.indexOf("@media (prefers-reduced-motion: reduce)");
  expect(start).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", css.indexOf("{", start)) + 1);
}

describe("focus sheet", () => {
  it("declares one ring width and one :focus-visible outline", () => {
    expect(focus).toContain("--da-focus-ring-width");
    expect(focus).toMatch(/:focus-visible\s*\{/);
    expect(focus).toContain("outline-color");
    expect(focus).toContain("outline-width");
    // Fallback names the alias, never a literal.
    expect(focus).toContain("var(--da-ring)");
  });

  it("suppresses the ring only for the pointer modality", () => {
    expect(focus).toMatch(
      /html\[data-input-modality=['"]pointer['"]\]\s+body\s+:focus-visible:not\(:read-write\)/,
    );
    expect(focus).toContain("--da-focus-ring-color: transparent");
  });
});

describe("motion sheet", () => {
  it("declares the duration and easing tokens", () => {
    for (const duration of DURATIONS) expect(motion).toContain(`${duration}:`);
    expect(motion).toContain("--da-ease-in-out:");
  });

  it("keeps one global reduced-motion block that zeroes every duration", () => {
    expect(motion.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g)).toHaveLength(1);
    const block = reduceBlock(motion);
    for (const duration of DURATIONS) expect(block).toContain(`${duration}: 0s`);
    for (const [name, css] of Object.entries({ ...consumerSheets, "tokens.css": tokens })) {
      if (name === "motion.css") continue;
      expect(css, `${name} must not repeat the media query`).not.toContain(
        "prefers-reduced-motion",
      );
    }
  });
});

describe("sheet hygiene", () => {
  it("keeps radius literals out of every sheet but the token sheet", () => {
    const literalRadius = /border-radius\s*:\s*(?!var\()/;
    for (const [name, css] of Object.entries(consumerSheets)) {
      expect(css, `${name} must not declare a literal border-radius`).not.toMatch(literalRadius);
    }
    // Inside the token sheet the radius scale is tokens, never a raw property.
    expect(tokens).not.toMatch(/border-radius\s*:/);
    expect(tokens).toContain("--da-radius");
  });

  it("imports the three sheets in order from the entry point", () => {
    const order = ["./tokens.css", "./focus.css", "./motion.css"].map((specifier) =>
      index.indexOf(specifier),
    );
    expect(order.every((position) => position > -1)).toBe(true);
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });
});
