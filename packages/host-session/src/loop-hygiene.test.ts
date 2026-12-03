import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Conversation, ConversationId, Submission } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import {
  HostConversationContext,
  LOOP_HYGIENE_CONTEXT_FORM,
  LOOP_HYGIENE_CONTEXT_SOURCE,
} from "./conversation-context.js";

const CONVERSATION = 7 as ConversationId;
const CONTEXT = {} as SessionContext;

/** The request id's content digest: `sha1(text)` truncated to sixteen hex characters. */
function digestOf(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

interface WrittenDraft {
  readonly type: "write";
  readonly requestId: string;
  readonly entry: {
    readonly kind: string;
    readonly model: readonly {
      readonly role: "user";
      readonly content: string;
      readonly timestamp: number;
    }[];
    readonly data: Record<string, unknown>;
  };
}

function submissionOf(id: number, status: "done" | "unanswered" = "done"): Submission {
  return {
    id,
    wait: async () => ({ status }),
    abort: async () => "aborted",
  } as unknown as Submission;
}

interface FakeConversationOptions {
  readonly entries?: readonly { readonly id: number }[];
  readonly submit?: () => Promise<Submission>;
  readonly context?: () => Promise<{ readonly entries: readonly { readonly id: number }[] }>;
}

/** The conversation surface the reminder writer reads and submits through. */
function conversationOf(options: FakeConversationOptions = {}): {
  readonly conversation: Conversation;
  readonly drafts: WrittenDraft[];
} {
  const drafts: WrittenDraft[] = [];
  const conversation = {
    id: CONVERSATION,
    async context() {
      return options.context === undefined
        ? { entries: options.entries ?? [{ id: 10 }, { id: 20 }] }
        : options.context();
    },
    async submit(draft: WrittenDraft) {
      drafts.push(draft);
      return options.submit === undefined ? submissionOf(1) : options.submit();
    },
  } as unknown as Conversation;
  return { conversation, drafts };
}

type OptionsOfHostConversationContext = ConstructorParameters<typeof HostConversationContext>[0];

/** The runtime-context owner over one fake conversation; no real store is read. */
function ownerOf(
  conversation: Conversation | undefined,
  options: {
    readonly reported?: unknown[];
    readonly loopHygiene?: { reset(sessionId: string): void };
  } = {},
): HostConversationContext {
  const runtime = {
    async conversation() {
      return conversation;
    },
  } as unknown as SessionRuntime;
  return new HostConversationContext({
    runtime,
    context: CONTEXT,
    prompt: {} as OptionsOfHostConversationContext["prompt"],
    instructions: {
      config: { maxBytes: 1000 } as OptionsOfHostConversationContext["instructions"]["config"],
      userGlobalRoots: [],
    },
    windowOf: () => undefined,
    skills: {} as OptionsOfHostConversationContext["skills"],
    ...(options.loopHygiene === undefined ? {} : { loopHygiene: options.loopHygiene }),
    ...(options.reported === undefined
      ? {}
      : { onReport: (error: unknown) => options.reported?.push(error) }),
  });
}

test("a reminder is one unkeyed da.context write with the loop-check provenance", async () => {
  const { conversation, drafts } = conversationOf();
  const owner = ownerOf(conversation);
  const text = "the gentle reminder text";

  await owner.admitLoopReminder("7", {
    sessionId: "7",
    tool: "grep_files",
    count: 3,
    text,
  });

  assert.equal(drafts.length, 1);
  const draft = drafts[0];
  assert.ok(draft !== undefined);
  assert.equal(draft.type, "write");
  assert.equal(draft.entry.kind, "da.context");
  const message = draft.entry.model[0];
  assert.ok(message !== undefined);
  assert.equal(message.role, "user");
  assert.equal(message.content, text);
  assert.equal(typeof message.timestamp, "number");
  // The source literal is the client label key's cross-check (the card test owns the label).
  assert.equal(draft.entry.data["source"], LOOP_HYGIENE_CONTEXT_SOURCE);
  assert.equal(draft.entry.data["source"], "loop-hygiene");
  assert.equal(draft.entry.data["producer"], "host");
  assert.equal(draft.entry.data["form"], LOOP_HYGIENE_CONTEXT_FORM);
  assert.equal(draft.entry.data["form"], "loop-check");
  assert.equal(draft.entry.data["tool"], "grep_files");
  assert.equal(draft.entry.data["count"], 3);
  assert.equal(draft.entry.data["timestamp"], message.timestamp);
  // A non-empty surface names both ends of the visible entry list.
  assert.equal(draft.requestId, `da.context:loop-hygiene:loop-check:${digestOf(text)}:10-20`);
});

test("two firings submit twice: an unkeyed admission never coalesces", async () => {
  const { conversation, drafts } = conversationOf();
  const owner = ownerOf(conversation);

  await owner.admitLoopReminder("7", {
    sessionId: "7",
    tool: "grep_files",
    count: 3,
    text: "first",
  });
  await owner.admitLoopReminder("7", {
    sessionId: "7",
    tool: "grep_files",
    count: 5,
    text: "second",
  });

  assert.equal(drafts.length, 2);
  assert.notEqual(drafts[0]?.requestId, drafts[1]?.requestId);
});

test("a visible rejection is silent", async () => {
  const reported: unknown[] = [];
  const { conversation } = conversationOf({
    context: async () => {
      throw new Error("visible boom");
    },
  });
  const owner = ownerOf(conversation, { reported });

  await assert.doesNotReject(() =>
    owner.admitLoopReminder("7", { sessionId: "7", tool: "read", count: 3, text: "reminder" }),
  );
  assert.deepEqual(reported, []);
});

test("a submit failure is reported once by the writer and not rethrown to the tool", async () => {
  const failure = new Error("submit boom");
  const reported: unknown[] = [];
  const { conversation } = conversationOf({
    submit: async () => {
      throw failure;
    },
  });
  const owner = ownerOf(conversation, { reported });

  await assert.doesNotReject(() =>
    owner.admitLoopReminder("7", { sessionId: "7", tool: "read", count: 3, text: "reminder" }),
  );
  assert.deepEqual(reported, [failure]);
});

test("an unanswered settlement is silent", async () => {
  const reported: unknown[] = [];
  const { conversation } = conversationOf({
    submit: async () => submissionOf(1, "unanswered"),
  });
  const owner = ownerOf(conversation, { reported });

  await owner.admitLoopReminder("7", {
    sessionId: "7",
    tool: "read",
    count: 3,
    text: "reminder",
  });
  // Let the writer's settlement observation run.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reported, []);
});

test("an unknown session is a silent no-op", async () => {
  const reported: unknown[] = [];
  const owner = ownerOf(undefined, { reported });
  await assert.doesNotReject(() =>
    owner.admitLoopReminder("7", { sessionId: "7", tool: "read", count: 3, text: "reminder" }),
  );
  assert.deepEqual(reported, []);
});

test("resetLoopHygiene passes the exact session id and a missing port is a no-op", () => {
  const resets: string[] = [];
  const owner = ownerOf(conversationOf().conversation, {
    loopHygiene: { reset: (sessionId) => resets.push(sessionId) },
  });
  owner.resetLoopHygiene("42");
  assert.deepEqual(resets, ["42"]);

  const missing = ownerOf(conversationOf().conversation);
  assert.doesNotThrow(() => missing.resetLoopHygiene("42"));
});

test("a throwing reset port is reported and swallowed", () => {
  const reported: unknown[] = [];
  const owner = ownerOf(conversationOf().conversation, {
    reported,
    loopHygiene: {
      reset: () => {
        throw new Error("port boom");
      },
    },
  });
  assert.doesNotThrow(() => owner.resetLoopHygiene("7"));
  assert.equal(reported.length, 1);
});
