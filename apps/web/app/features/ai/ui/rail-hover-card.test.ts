import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const sheet = readFileSync(join(import.meta.dirname, "rail-hover-card.module.css"), "utf8");

/**
 * The rail's shared preview-card surface: the reference's 14rem card material with
 * the repo's token rule. Both cards (session row, workspace header) read it, so the
 * measurements live in one place rather than in either feature sheet.
 */
describe("rail-hover-card sheet", () => {
  it("ports the reference's card measurements", () => {
    expect(sheet).toMatch(/\.card\s*\{[^}]*width: auto;/s);
    expect(sheet).toMatch(/\.card\s*\{[^}]*padding: var\(--da-space-12\);/s);
    expect(sheet).toMatch(/\.card\s*\{[^}]*gap: var\(--da-space-8\);/s);
  });

  it("uses the repo's tokens, never raw colours or z-indexes", () => {
    expect(sheet).toMatch(/background-color: var\(--da-hovercard-bg\);/);
    expect(sheet).toMatch(/box-shadow: var\(--da-elevation-panel\);/);
    expect(sheet).toMatch(/z-index: var\(--da-z-popover\);/);
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sheet).not.toContain("--dc-");
  });
});
