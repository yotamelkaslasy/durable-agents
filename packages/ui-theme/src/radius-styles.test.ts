import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * The geometry contract for radius: every sheet value is either a `--da-radius-*`
 * token or a deliberately small drawing, and a full-round element states
 * `corner-shape: round` so the composer's squircle can never deform a pill.
 *
 * The scanner reads the source sheets as text. A violation is a literal off the
 * ladder, an unknown `--da-radius-*` name, or a full-round radius with no round
 * corner shape. The exemption ledger records an accepted violation by file,
 * selector and declaration; it is exact in both directions, so an entry that stops
 * being needed fails the test too.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "../../..");
const ledgerFile = join(here, "radius-exceptions.json");

/** The radius names the token sheet declares. */
const RADIUS_TOKENS = new Set(
  [
    ...readFileSync(join(here, "tokens.css"), "utf8").matchAll(
      /^\s*(--da-radius(?:-[a-z0-9-]+)?)\s*:/gm,
    ),
  ].map((match) => match[1] as string),
);

interface RadiusViolation {
  readonly kind: "literal" | "unknown-variable" | "unpaired";
  readonly file: string;
  readonly selector: string;
  readonly declaration: string;
}

interface RadiusException {
  readonly kind: RadiusViolation["kind"];
  readonly file: string;
  readonly selector: string;
  readonly declaration: string;
}

interface CssRule {
  readonly selector: string;
  readonly body: string;
}

/** The rules one sheet declares, with the selector a ledger entry names. */
function rulesOf(css: string): CssRule[] {
  const rules: CssRule[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] as string).trim().replace(/\s+/g, " ");
    if (selector.length === 0) continue;
    rules.push({ selector, body: match[2] as string });
  }
  return rules;
}

/** The declarations with the given property, as `{ value, text }`. */
function declarationsOf(body: string, property: string): { value: string; text: string }[] {
  const pattern = new RegExp(`(?:^|[;{])\\s*${property}\\s*:\\s*([^;]+);`, "g");
  return [...body.matchAll(pattern)].map((match) => ({
    value: (match[1] as string).trim(),
    text: `${property}: ${(match[1] as string).trim()};`,
  }));
}

/** Whether one space-separated radius component is an allowed literal drawing. */
function allowedLiteralComponent(component: string): boolean {
  if (component === "0" || component === "50%" || component === "9999px") return true;
  if (/^(inherit|initial|unset|revert|revert-layer)$/.test(component)) return true;
  const pixels = /^(\d+(?:\.\d+)?)px$/.exec(component);
  return pixels !== null && Number(pixels[1]) <= 4;
}

/** A full-round radius: the full token, a circle, or a pill literal. */
function isFullRound(value: string): boolean {
  return (
    value.includes("var(--da-radius-full)") ||
    /(^|[\s/])50%/.test(value) ||
    value.includes("9999px")
  );
}

/** Scan one sheet's text for radius violations. */
function scanSheet(file: string, css: string): RadiusViolation[] {
  const violations: RadiusViolation[] = [];
  for (const rule of rulesOf(css)) {
    const radii = declarationsOf(rule.body, "border-radius");
    for (const radius of radii) {
      const names = [...radius.value.matchAll(/var\((--da-radius(?:-[a-z0-9-]+)?)\)/g)].map(
        (match) => match[1] as string,
      );
      const unknown = names.find((name) => !RADIUS_TOKENS.has(name));
      if (unknown !== undefined) {
        violations.push({
          kind: "unknown-variable",
          file,
          selector: rule.selector,
          declaration: radius.text,
        });
        continue;
      }
      if (names.length > 0) continue;
      const components = radius.value.split(/\s+/).filter((part) => part !== "/");
      if (components.every(allowedLiteralComponent)) continue;
      violations.push({
        kind: "literal",
        file,
        selector: rule.selector,
        declaration: radius.text,
      });
    }
    const full = radii.some((radius) => isFullRound(radius.value));
    const roundCorner = declarationsOf(rule.body, "corner-shape").some(
      (shape) => shape.value === "round",
    );
    if (full && !roundCorner) {
      const radius = radii.find((candidate) => isFullRound(candidate.value));
      violations.push({
        kind: "unpaired",
        file,
        selector: rule.selector,
        declaration: radius?.text ?? "border-radius: <full>",
      });
    }
  }
  return violations;
}

/** Every source sheet the scanner owns, repo-relative and sorted. */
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

const sheets = sourceSheets();
const found = sheets.flatMap((file) => scanSheet(file, readFileSync(join(repoRoot, file), "utf8")));
const ledger = JSON.parse(readFileSync(ledgerFile, "utf8")) as RadiusException[];

function key(violation: RadiusViolation | RadiusException): string {
  return [violation.kind, violation.file, violation.selector, violation.declaration].join("\u0000");
}

describe("radius scanner", () => {
  it("scans every source sheet, not an empty set", () => {
    expect(sheets.length).toBeGreaterThan(100);
    expect(sheets).toContain("packages/ui-theme/src/tokens.css");
    expect(sheets).toContain("apps/web/app/styles/preflight.css");
  });

  it("allows ladder tokens, zero, ≤4 px drawings, circles and pills", () => {
    const css = `
      .a { border-radius: var(--da-radius-md); }
      .b { border-radius: 0; }
      .c { border-radius: 0 0 2px; }
      .d { border-radius: 50%; corner-shape: round; }
      .e { border-radius: 9999px; corner-shape: round; }
    `;
    expect(scanSheet("fixture.module.css", css)).toEqual([]);
  });

  it("reports an off-ladder literal, an unknown token and an unpaired circle", () => {
    const css = `
      .a { border-radius: 10px; }
      .b { border-radius: var(--da-radius-unknown); }
      .c { border-radius: 50%; }
      .d { border-radius: var(--da-radius-full); }
    `;
    const violations = scanSheet("fixture.module.css", css);
    expect(violations.map((violation) => violation.kind)).toEqual([
      "literal",
      "unknown-variable",
      "unpaired",
      "unpaired",
    ]);
    expect(violations[0]?.declaration).toBe("border-radius: 10px;");
  });

  it("matches every found violation to the exemption ledger and back", () => {
    const listed = new Set(ledger.map(key));
    const actual = new Set(found.map(key));
    for (const violation of found) {
      expect(listed.has(key(violation)), `unrecorded exception: ${key(violation)}`).toBe(true);
    }
    for (const exception of ledger) {
      expect(actual.has(key(exception)), `stale exception: ${key(exception)}`).toBe(true);
    }
  });

  it("keeps every full-round element on a round corner shape", () => {
    expect(found.filter((violation) => violation.kind === "unpaired")).toEqual([]);
  });
});
