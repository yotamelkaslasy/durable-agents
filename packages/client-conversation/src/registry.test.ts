import { describe, expect, it } from "vite-plus/test";

import { ConversationTargetRegistry, DEFAULT_CONVERSATION_TARGET_ID } from "./registry.ts";
import type { ConversationTarget } from "./types.ts";

function target(id: string, order?: number): ConversationTarget {
  return {
    id,
    label: id,
    ...(order === undefined ? {} : { order }),
    layout: "in-flow",
    Pane: () => null,
  };
}

describe("ConversationTargetRegistry", () => {
  it("registers targets in order then id, never registration order", () => {
    const registry = new ConversationTargetRegistry([
      target("z"),
      target("trajectory", 10),
      target("chat", 0),
      target("a"),
    ]);
    expect(registry.list().map((row) => row.id)).toEqual(["a", "chat", "z", "trajectory"]);
  });

  it("refuses a duplicate id", () => {
    expect(() => new ConversationTargetRegistry([target("chat"), target("chat")])).toThrow(
      'Slot "conversation.targets" already has an entry with key "chat"',
    );
  });

  it("resolves a stored id, then the default, never the first registered", () => {
    const registry = new ConversationTargetRegistry([target("trajectory", 10), target("chat", 0)]);
    expect(registry.resolve("trajectory")?.id).toBe("trajectory");
    expect(registry.resolve("missing")?.id).toBe(DEFAULT_CONVERSATION_TARGET_ID);
    expect(registry.resolve(null)?.id).toBe(DEFAULT_CONVERSATION_TARGET_ID);
    expect(registry.resolve(undefined)?.id).toBe(DEFAULT_CONVERSATION_TARGET_ID);
  });

  it("falls back to the first target when the roster has no default id", () => {
    const registry = new ConversationTargetRegistry([target("trajectory", 10)]);
    expect(registry.resolve("missing")?.id).toBe("trajectory");
  });

  it("gets a target by id and resolves nothing for an empty roster", () => {
    const registry = new ConversationTargetRegistry([target("chat")]);
    expect(registry.get("chat")?.label).toBe("chat");
    expect(registry.get("missing")).toBeUndefined();
    expect(new ConversationTargetRegistry([]).resolve("chat")).toBeUndefined();
  });
});
