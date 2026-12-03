import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";

/** The block's sheet contract: token-driven surfaces, no literal colour, bounded body. */
const here = dirname(fileURLToPath(import.meta.url));
const sheet = readFileSync(join(here, "json-block.module.css"), "utf8");

describe("json-block styles", () => {
  it("paints only tokens", () => {
    expect(sheet).not.toMatch(/--dsw-|#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it("keeps the code-block surface on the token ladder", () => {
    expect(sheet).toContain("background: var(--da-code-bg)");
    expect(sheet).toContain("border-radius: var(--da-radius-lg)");
    expect(sheet).toContain("max-height: 200px");
  });
});
