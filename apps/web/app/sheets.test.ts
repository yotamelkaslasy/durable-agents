import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { LITERAL_COLOUR } from "@durable-agents/ui-theme";

const root = import.meta.dirname;
const repoRoot = join(root, "..", "..", "..");
const packagesRoot = join(repoRoot, "packages");
const rootSource = readFileSync(join(root, "root.tsx"), "utf8");
const themeSource = readFileSync(join(root, "theme.ts"), "utf8");
const rawZ = /z-index\s*:\s*(?!var\(|auto\b)-?\d+/;

function cssFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...cssFiles(path));
    else if (entry.endsWith(".css")) found.push(path);
  }
  return found;
}

/**
 * Sheets in every `packages/client-*` source, discovered from the directory so a new client
 * package is covered without an edit. Session 11 moved the tool cards' sheets here; before
 * that this test only scanned the app, exactly as `seam.test.ts` once did.
 */
function clientPackageSheets(): string[] {
  return readdirSync(packagesRoot)
    .filter(
      (name) => name.startsWith("client-") && statSync(join(packagesRoot, name)).isDirectory(),
    )
    .flatMap((name) => {
      const src = join(packagesRoot, name, "src");
      return existsSync(src) ? cssFiles(src) : [];
    });
}

describe("feature sheets", () => {
  const files = [...cssFiles(import.meta.dirname), ...clientPackageSheets()];

  it("paints with tokens and does not speak the other product", () => {
    expect(files.length).toBeGreaterThan(1);
    for (const file of files) {
      const css = readFileSync(file, "utf8");
      expect(css, file).not.toMatch(LITERAL_COLOUR);
      expect(css, file).not.toMatch(rawZ);
      expect(css, file).not.toContain("--dc-");
      expect(css, file).not.toContain("data-dc-");
      expect(css, file).not.toContain("dashboard-chat");
    }
  });

  it("follows the moved tool-card sheets into their client package", () => {
    expect(clientPackageSheets()).toEqual(
      expect.arrayContaining([
        join(packagesRoot, "client-tools", "src", "chat-tool-call-body.module.css"),
        join(packagesRoot, "client-tools", "src", "chat-tool-details-card.module.css"),
      ]),
    );
  });
});

describe("the document shell", () => {
  it("lets React own the <html> attributes and style from a server-readable first paint", () => {
    // Nothing may paint the theme or the content width before hydrateRoot adopts the
    // document: no anti-flash script, no inline width script, and no imperative theme
    // writer in the preference store.
    expect(rootSource).not.toContain("ANTI_FLASH_SCRIPT");
    expect(existsSync(join(root, "anti-flash.ts"))).toBe(false);
    // Decision D1 (2026-10-25): the old pre-hydration script was a second writer of the
    // same `<html style>` attribute React owns. The width arrives from the loader's
    // cookie mirror and is rendered in the `style` prop, so the shell has no scripts.
    expect(rootSource).not.toMatch(/<script\b/);
    expect(rootSource).not.toContain("dangerouslySetInnerHTML");
    expect(rootSource).toContain("chatWidthFirstPaintFromCookieHeader");
    expect(rootSource).toContain("--chat-user-width");
    expect(rootSource).toContain("contentWidth");
    expect(themeSource).not.toMatch(
      /document\.documentElement\.(setAttribute|removeAttribute|style)/,
    );
    // The root loader supplies the cookie mirrors so the server HTML is styled, and the
    // shell renders the attributes declaratively from the ui-theme names.
    expect(rootSource).toContain("useLoaderData");
    expect(rootSource).toContain("themeFirstPaintFromCookieHeader");
    expect(themeSource).toContain("document.cookie");
    expect(rootSource).toContain("DA_THEME_ATTRIBUTE");
    expect(rootSource).toContain("DA_DARK_THEME_ATTRIBUTE");
    expect(rootSource).toContain("DA_GLASS_ATTRIBUTE");
  });
});
