import { describe, expect, it } from "vite-plus/test";

import { createSlotRegistry } from "./registry.ts";

declare module "./registry.ts" {
  interface SlotMap {
    "test.one": number;
    "test.list": string;
    "test.keyed": { label: string };
  }
}

describe("SlotRegistry", () => {
  it("refuses an undeclared key and a second declaration", () => {
    const slots = createSlotRegistry();
    expect(() => slots.register("test.one", { id: "a", owner: "t", value: 1 })).toThrow(
      'Slot "test.one" is not declared',
    );
    slots.declare("test.one", { kind: "single", scope: "root" });
    expect(() => slots.declare("test.one", { kind: "single", scope: "root" })).toThrow(
      'Slot "test.one" is already declared',
    );
    expect(slots.declared("test.one")).toBe(true);
    expect(slots.declaration("test.one")).toEqual({ kind: "single", scope: "root" });
  });

  it("single keeps one entry and returns its unregister", () => {
    const slots = createSlotRegistry();
    slots.declare("test.one", { kind: "single", scope: "root" });
    const off = slots.register("test.one", { id: "a", owner: "t", value: 1 });
    expect(slots.single("test.one")?.value).toBe(1);
    expect(() => slots.register("test.one", { id: "b", owner: "t", value: 2 })).toThrow(
      'Slot "test.one" is single and already has an entry',
    );
    off();
    expect(slots.single("test.one")).toBeUndefined();
  });

  it("list orders by order then id, not by registration", () => {
    const slots = createSlotRegistry();
    slots.declare("test.list", { kind: "list", scope: "session" });
    slots.register("test.list", { id: "z", owner: "t", value: "z" });
    slots.register("test.list", { id: "a", owner: "t", value: "a" });
    slots.register("test.list", { id: "b", owner: "t", order: -1, value: "b" });
    slots.register("test.list", { id: "c", owner: "t", order: -1, value: "c" });
    expect(slots.entries("test.list").map((row) => row.value)).toEqual(["b", "c", "a", "z"]);
  });

  it("keyed requires an entry key and refuses a duplicate", () => {
    const slots = createSlotRegistry();
    slots.declare("test.keyed", { kind: "keyed", scope: "session" });
    slots.register("test.keyed", { id: "1", owner: "t", key: "x", value: { label: "X" } });
    expect(() =>
      slots.register("test.keyed", { id: "2", owner: "t", key: "x", value: { label: "Y" } }),
    ).toThrow('Slot "test.keyed" already has an entry with key "x"');
    slots.register("test.keyed", { id: "3", owner: "t", key: "y", value: { label: "Y" } });
    expect(() =>
      slots.register("test.keyed", { id: "4", owner: "t", value: { label: "Z" } }),
    ).toThrow('Slot "test.keyed" is keyed and needs an entry key');
    expect([...slots.keyed("test.keyed").keys()]).toEqual(["x", "y"]);
  });

  it("rejects a keyed-only shape on the wrong cardinality", () => {
    const slots = createSlotRegistry();
    slots.declare("test.list", { kind: "list", scope: "root" });
    expect(() =>
      slots.register("test.list", { id: "a", owner: "t", key: "x", value: "a" }),
    ).toThrow('Slot "test.list" is not keyed and cannot take an entry key');
  });

  it("returns a copy so callers cannot mutate the registry", () => {
    const slots = createSlotRegistry();
    slots.declare("test.list", { kind: "list", scope: "root" });
    slots.register("test.list", { id: "a", owner: "t", value: "a" });
    const rows = slots.entries("test.list") as unknown as unknown[];
    rows.length = 0;
    expect(slots.entries("test.list")).toHaveLength(1);
  });
});
