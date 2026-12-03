import { createSlotRegistry } from "@durable-agents/client-ui-slots";

import type { ConversationTarget } from "./types.ts";

declare module "@durable-agents/client-ui-slots" {
  interface SlotMap {
    "conversation.targets": ConversationTarget;
  }
}

/** The slot the roster lives in: keyed by target id, bound to a session. */
const TARGETS_SLOT = "conversation.targets" as const;

/**
 * The default target. A stored preference that names no registered target resolves here,
 * never to whichever target registered first (the rule the old `chat-views` roster encoded).
 */
export const DEFAULT_CONVERSATION_TARGET_ID = "chat";

/**
 * The conversation target roster as a keyed slot registry. Duplicate ids throw at construction;
 * ordering is the slot registry's (order, then id), not registration order.
 */
export class ConversationTargetRegistry {
  readonly #slots = createSlotRegistry();

  constructor(targets: readonly ConversationTarget[]) {
    this.#slots.declare(TARGETS_SLOT, { kind: "keyed", scope: "session" });
    for (const target of targets) {
      this.#slots.register(TARGETS_SLOT, {
        id: target.id,
        owner: `conversation:${target.id}`,
        key: target.id,
        ...(target.order === undefined ? {} : { order: target.order }),
        value: target,
      });
    }
  }

  /** The registered targets in strip order. */
  list(): readonly ConversationTarget[] {
    return this.#slots.entries(TARGETS_SLOT).map((entry) => entry.value);
  }

  /** The target with this id, if one is registered. */
  get(id: string): ConversationTarget | undefined {
    return this.#slots.keyed(TARGETS_SLOT).get(id)?.value;
  }

  /**
   * Resolve a stored selection: an id the roster names; else the declared default; else the
   * first target only when the roster has no default; else nothing. A roster that has the
   * default never falls back to registration order.
   */
  resolve(selectedId: string | null | undefined): ConversationTarget | undefined {
    if (selectedId !== null && selectedId !== undefined) {
      const selected = this.get(selectedId);
      if (selected !== undefined) return selected;
    }
    return this.get(DEFAULT_CONVERSATION_TARGET_ID) ?? this.list()[0];
  }
}
