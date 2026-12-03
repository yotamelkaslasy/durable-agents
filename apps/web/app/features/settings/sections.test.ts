import { HostSettingsSchema } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  pageFieldPaths,
  parseIntegerInRange,
  SETTINGS_CONTROLS,
  type EveryField,
} from "./controls.ts";
import { SETTINGS_SECTION_IDS } from "./section-ids.ts";
import { SETTINGS_SECTIONS } from "./sections.ts";

/** The type gate, stated once: the record is a complete `EveryField`. */
const RECORD: EveryField = SETTINGS_CONTROLS;

type LeafTree = { readonly [key: string]: string | LeafTree };

/** Every page id one section's leaves name, with `lsp.vtsls` expanded. */
function leafTargets(tree: LeafTree): string[] {
  return Object.values(tree).flatMap((target) =>
    typeof target === "string" ? [target] : leafTargets(target),
  );
}

const HOST_BACKED = SETTINGS_SECTION_IDS.filter((id) => id !== "appearance");

describe("the settings field record", () => {
  it("names a host-backed card for every leaf", () => {
    for (const target of leafTargets(RECORD)) {
      expect(HOST_BACKED).toContain(target);
    }
  });

  it("uses every host-backed card, and gives each section's leaves one page", () => {
    expect([...new Set(leafTargets(RECORD))].sort()).toEqual([...HOST_BACKED].sort());
    for (const [section, leaves] of Object.entries(RECORD)) {
      expect(new Set(leafTargets(leaves)).size, section).toBe(1);
    }
  });

  it("keeps the card catalogue and ID tuple in agreement without duplicate IDs", () => {
    const cardIds = SETTINGS_SECTIONS.map((section) => section.id);

    expect(new Set(cardIds).size).toBe(cardIds.length);
    expect(new Set(SETTINGS_SECTION_IDS).size).toBe(SETTINGS_SECTION_IDS.length);
    expect(cardIds).toEqual([...SETTINGS_SECTION_IDS]);
  });

  it("matches the runtime host-settings schema key set, section by section", () => {
    const sections = HostSettingsSchema.properties;
    expect(Object.keys(RECORD).sort()).toEqual(Object.keys(sections).sort());

    const { lsp, ...flat } = RECORD;
    for (const [section, leaves] of Object.entries(flat)) {
      const schema = sections[section as keyof typeof flat];
      expect(Object.keys(leaves).sort(), section).toEqual(Object.keys(schema.properties).sort());
    }
    expect(Object.keys(lsp)).toEqual(Object.keys(sections.lsp.properties));
    expect(Object.keys(lsp.vtsls).sort()).toEqual(
      Object.keys(sections.lsp.properties.vtsls.properties).sort(),
    );
  });

  it("counts forty-eight declared leaves", () => {
    const all = HOST_BACKED.flatMap((id) => pageFieldPaths(id));
    expect(all).toHaveLength(48);
    expect(new Set(all).size).toBe(48);
  });

  it("flattens one page to dotted paths in record order", () => {
    expect(pageFieldPaths("sandbox")).toEqual([
      "sandbox.defaultMode",
      "sandbox.additionalWritableRoots",
    ]);
    expect(pageFieldPaths("terminal-jobs")).toEqual([
      "terminal.scrollbackLines",
      "terminal.maxResultBytes",
      "terminal.sendTimeoutMs",
      "jobs.waitTimeoutMs",
      "jobs.maxWaitTimeoutMs",
    ]);
    expect(pageFieldPaths("lsp")[0]).toBe("lsp.vtsls.command");
  });
});

describe("parseIntegerInRange", () => {
  it("accepts a trimmed whole number inside the range", () => {
    expect(parseIntegerInRange(" 16 ", 16, 1000)).toBe(16);
    expect(parseIntegerInRange("1000", 16, 1000)).toBe(1000);
  });

  it("refuses blank, signed, fractional and out-of-range text", () => {
    for (const text of ["", "  ", "-1", "1.5", "1e3", "15", "1001", "many"]) {
      expect(parseIntegerInRange(text, 16, 1000), text).toBeNull();
    }
  });
});
