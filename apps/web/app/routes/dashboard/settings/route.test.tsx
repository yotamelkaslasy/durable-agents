import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { SETTINGS_SECTION_IDS } from "../../../features/settings/section-ids.ts";
import { SETTINGS_SECTIONS } from "../../../features/settings/sections.ts";
import routes from "../../../routes.ts";

const appRoot = join(import.meta.dirname, "..", "..", "..");
const routesSource = readFileSync(join(appRoot, "routes.ts"), "utf8");

describe("the settings route table", () => {
  it("mounts the hub and each card's path/module pair at its actual destination", () => {
    const dashboards = routes.filter((entry) => entry.path === "dashboard");
    expect(dashboards).toHaveLength(1);
    const dashboard = dashboards[0]!;
    expect(dashboard.file).toBe("./routes/dashboard/route.tsx");

    const settingsRoutes = dashboard.children?.filter((entry) => entry.path === "settings") ?? [];
    expect(settingsRoutes).toHaveLength(1);
    const settings = settingsRoutes[0]!;
    expect(settings.file).toBe("./routes/dashboard/settings/route.tsx");

    const indexes = settings.children?.filter((entry) => entry.index) ?? [];
    expect(indexes).toHaveLength(1);
    expect(indexes[0]?.file).toBe("./routes/dashboard/settings/index.tsx");

    for (const id of SETTINGS_SECTION_IDS) {
      const children = settings.children?.filter((entry) => entry.path === id) ?? [];
      expect(children, id).toHaveLength(1);
      const child = children[0]!;
      expect(child.file).toBe(`./routes/dashboard/settings/${id}/index.tsx`);

      const card = SETTINGS_SECTIONS.find((section) => section.id === id);
      expect(card?.to).toBe(`/${dashboard.path}/${settings.path}/${child.path}`);
    }
  });

  it("has no account, AI or placeholder settings routes", () => {
    for (const retired of ["account", "ai.tsx", "placeholder"]) {
      expect(routesSource).not.toContain(retired);
    }
    expect(existsSync(join(import.meta.dirname, "account.tsx"))).toBe(false);
    expect(existsSync(join(import.meta.dirname, "ai.tsx"))).toBe(false);
    expect(existsSync(join(import.meta.dirname, "placeholder.tsx"))).toBe(false);
    expect(existsSync(join(import.meta.dirname, "page.module.css"))).toBe(false);
  });

  it("keeps the layout, hub and Appearance outside the settings provider", () => {
    const column = readFileSync(join(import.meta.dirname, "route.tsx"), "utf8");
    expect(column).toContain("Outlet");
    expect(column).not.toContain("SettingsProvider");
    for (const file of ["index.tsx", "appearance/index.tsx"]) {
      const page = readFileSync(join(import.meta.dirname, file), "utf8");
      expect(page).not.toContain("SettingsProvider");
    }
  });

  it("wraps each host-backed page in the shared settings provider", () => {
    for (const section of [
      "general",
      "agent-loop",
      "subagents",
      "shell",
      "terminal-jobs",
      "context",
      "references",
      "memory",
      "sandbox",
      "lsp",
    ]) {
      const page = readFileSync(join(import.meta.dirname, section, "index.tsx"), "utf8");
      expect(page).toContain("SettingsProvider");
    }
  });
});
