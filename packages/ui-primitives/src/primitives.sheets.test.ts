import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/** Same pattern as `@durable-agents/ui-theme`'s `LITERAL_COLOUR`. Duplicated so this package does not depend on the theme package. */
const LITERAL_COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\((?!\s*from\b)/;

const here = dirname(fileURLToPath(import.meta.url));
const sheets = readdirSync(here).filter((name) => name.endsWith(".module.css"));
const rawZ = /z-index\s*:\s*(?!var\(|auto\b)-?\d+/;

describe("primitive sheets", () => {
  it("finds a module stylesheet per primitive", () => {
    expect(sheets.length).toBeGreaterThanOrEqual(5);
  });

  it.each(sheets)("%s has no literal colour, raw z-index, or old token prefix", (name) => {
    const css = readFileSync(join(here, name), "utf8");
    expect(css, name).not.toMatch(LITERAL_COLOUR);
    expect(css, name).not.toMatch(rawZ);
    expect(css, name).not.toContain("--dc-");
    expect(css, name).not.toContain("data-dc-");
    expect(css, name).not.toContain("dashboard-chat");
    expect(css, name).toContain("--da-");
  });

  it.each(sheets)("%s uses camelCase classes and no :global escape", (name) => {
    const css = readFileSync(join(here, name), "utf8");
    const classes = [...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((match) => match[1] as string);
    expect(classes.length).toBeGreaterThan(0);
    for (const className of classes) {
      expect(className, `${name}: .${className}`).not.toContain("-");
    }
    expect(css).not.toContain(":global");
  });
});
