import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULT_INSTRUCTIONS_CONFIG } from "@durable-agents/host-agent-instructions";
import type {
  Conversation,
  ConversationId,
  EntryDraft,
  EntryRecord,
  JsonObject,
  Submission,
  SubmissionId,
} from "@earendil-works/pi-durable";
import { contextSurfaceOf, SourcedContextWriter, type SourcedContextDraft } from "./admission.js";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { InstructionsContext } from "./instructions-context.js";

/**
 * F4 (verifier LOW) — pending-write coalescing race, deterministically.
 *
 * A boundary can place the queued write between a compose's visibility read and the
 * coalescing withdrawal. The old submission is then no longer withdrawable ("settled"),
 * the old draft is visible, and admitting the pre-merged draft would repeat its block.
 * The writer must report the refusal (undefined) and the instructions consumer must
 * recompose against the now-visible surface and admit only genuinely new transitions.
 *
 * The fake conversation/submission makes the placement exact: the first submission's
 * abort() places its entry and returns "settled", so the race is reproduced without any
 * timing or real harness.
 */

type AbortOutcome = "aborted" | "already_placed" | "settled";

interface FakeSubmissionRecord {
  readonly entry: EntryDraft;
  readonly submission: Submission;
  readonly requestId?: string;
}

class FakeConversation {
  readonly id = 7 as ConversationId;
  readonly entries: EntryRecord[] = [];
  readonly submissions: FakeSubmissionRecord[] = [];
  /** The outcome the next abort() call reports; a placed write reports "settled". */
  abortOutcome: AbortOutcome = "aborted";
  /** Throw instead of reporting an outcome (a closing harness). */
  abortThrows = false;

  async context(): Promise<{
    readonly head: EntryRecord | undefined;
    readonly entries: readonly EntryRecord[];
    readonly contributions: readonly (readonly unknown[])[];
    readonly messages: readonly unknown[];
  }> {
    return {
      head: this.entries[0],
      entries: [...this.entries],
      contributions: [],
      messages: [],
    };
  }

  async submit(draft: {
    readonly entry: EntryDraft;
    readonly requestId?: string;
  }): Promise<Submission> {
    const id = this.submissions.length + 1;
    const entry = draft.entry;
    const submission: Submission = {
      id: id as SubmissionId,
      status: async () => ({ id, type: "write", status: "queued" }) as never,
      // Never settles on its own: the test calls abort() to reproduce the boundary.
      wait: () => new Promise<never>(() => {}),
      abort: async () => {
        if (this.abortThrows) throw new Error("harness closed");
        const outcome = this.abortOutcome;
        if (outcome === "settled") this.place(entry);
        return outcome;
      },
    };
    this.submissions.push({
      entry,
      submission,
      ...(draft.requestId === undefined ? {} : { requestId: draft.requestId }),
    });
    return submission;
  }

  /** Simulates the boundary placing one written entry into the active surface. */
  place(entry: EntryDraft): void {
    this.entries.push({
      id: (this.entries.length + 100) as EntryRecord["id"],
      conversationId: this.id,
      kind: entry.kind,
      ...(entry.model === undefined ? {} : { model: entry.model }),
      ...(entry.data === undefined ? {} : { data: entry.data }),
    });
  }
}

function fakeWriter(_conversation: FakeConversation): SourcedContextWriter {
  return new SourcedContextWriter({
    runtime: {} as SessionRuntime,
    context: {} as SessionContext,
  });
}

function instructionsDraft(text: string, _requestIdForm: string): SourcedContextDraft {
  return {
    source: "agent-instructions",
    producer: "workspace",
    text,
    timestamp: 1,
    data: { form: "instructions", changes: [] } as JsonObject,
  };
}

test("explicit recovery request identity survives a changed visible surface", async () => {
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const draft = instructionsDraft("fixed warning", "notice");
  await writer.admit(conversation as unknown as Conversation, draft, {
    surface: { head: undefined, tail: undefined },
    requestId: "storage-recovery:fixed",
  });
  await writer.admit(conversation as unknown as Conversation, draft, {
    surface: { head: 1, tail: 2 },
    requestId: "storage-recovery:fixed",
  });
  assert.deepEqual(
    conversation.submissions.map(({ requestId }) => requestId),
    ["storage-recovery:fixed", "storage-recovery:fixed"],
  );
});

test("coalescing refuses the stale merged draft when the queued write became visible (F4)", async () => {
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const surface = contextSurfaceOf(conversation.entries);
  const first = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("BASELINE", "baseline"),
    { coalesceKey: "instructions", surface },
  );
  assert.ok(first !== undefined);
  assert.equal(conversation.submissions.length, 1);
  assert.notEqual(writer.pendingDraft("7", "instructions"), undefined);

  // The boundary places the queued write before the changed draft is admitted.
  conversation.abortOutcome = "settled";
  const merged = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("BASELINE\n\nDELTA", "merged"),
    { coalesceKey: "instructions", surface },
  );
  assert.equal(merged, undefined, "the stale pre-merged draft must not be admitted");
  assert.equal(conversation.submissions.length, 1, "no duplicate write was submitted");
  assert.equal(writer.pendingDraft("7", "instructions"), undefined, "the old pending is dropped");
  assert.equal(conversation.entries.length, 1, "the boundary placed exactly one entry");

  // The consumer recompose: the now-visible surface is the base, only new transitions go.
  conversation.abortOutcome = "aborted";
  const recomposed = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("DELTA", "recomposed"),
    { coalesceKey: "instructions", surface: contextSurfaceOf(conversation.entries) },
  );
  assert.ok(recomposed !== undefined);
  assert.equal(conversation.submissions.length, 2);
  const second = conversation.submissions[1];
  assert.ok(second !== undefined);
  const content = second.entry.model?.[0]?.content;
  assert.equal(typeof content, "string");
  assert.equal((content as string).includes("DELTA"), true);
});

test("coalescing replaces a still-queued draft after a successful withdrawal", async () => {
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const surface = contextSurfaceOf(conversation.entries);
  const first = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("QUEUED", "queued"),
    { coalesceKey: "instructions", surface },
  );
  assert.ok(first !== undefined);
  conversation.abortOutcome = "aborted";
  const replaced = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("QUEUED\n\nNEXT", "replaced"),
    { coalesceKey: "instructions", surface },
  );
  assert.ok(replaced !== undefined);
  assert.equal(conversation.submissions.length, 2);
  assert.equal(writer.pendingDraft("7", "instructions")?.draft.text, "QUEUED\n\nNEXT");
});

test("an identical pending draft coalesces without abort or submit", async () => {
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const surface = contextSurfaceOf(conversation.entries);
  const first = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("SAME", "same-1"),
    { coalesceKey: "instructions", surface },
  );
  assert.ok(first !== undefined);
  const again = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("SAME", "same-2"),
    { coalesceKey: "instructions", surface },
  );
  assert.equal(again?.submissionId, first.submissionId);
  assert.equal(conversation.submissions.length, 1);
});

test("an unobservable abort keeps the pending write and refuses the stale draft", async () => {
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const surface = contextSurfaceOf(conversation.entries);
  await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("QUEUED", "queued"),
    { coalesceKey: "instructions", surface },
  );
  conversation.abortThrows = true;
  const refused = await writer.admit(
    conversation as unknown as Conversation,
    instructionsDraft("QUEUED\n\nNEXT", "merged"),
    { coalesceKey: "instructions", surface },
  );
  assert.equal(refused, undefined);
  assert.equal(conversation.submissions.length, 1);
  assert.equal(
    writer.pendingDraft("7", "instructions")?.draft.text,
    "QUEUED",
    "the pending write stays tracked so a later compose retries it",
  );
});
test("the instructions consumer recomposes once and admits only new transitions when a queued block became visible", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "da-f4-instructions-"));
  try {
    await writeFile(join(workspace, "AGENTS.md"), "Original rule.");
    const conversation = new FakeConversation();
    const writer = fakeWriter(conversation);
    const instructions = new InstructionsContext({
      config: DEFAULT_INSTRUCTIONS_CONFIG,
      userGlobalRoots: [],
      writer,
      sessionWindow: async () => undefined,
    });
    const target = conversation as unknown as Conversation;
    await instructions.ensureBeforeSubmit(target, workspace);
    assert.equal(conversation.submissions.length, 1);
    const baseline = conversation.submissions[0]?.entry.model?.[0]?.content;
    assert.equal(typeof baseline, "string");
    assert.equal((baseline as string).includes("Original rule."), true);

    // The queued baseline is placed by the boundary exactly while the touch reconcile
    // withdraws it; the writer refuses the pre-merged draft and the consumer recomposes.
    await writeFile(join(workspace, "AGENTS.md"), "Revised rule.");
    conversation.abortOutcome = "settled";
    await instructions.touched(target, workspace, [join(workspace, "AGENTS.md")]);

    // Exactly two writes: the placed baseline, then one delta-only message. No merged
    // draft repeating the baseline block was admitted.
    assert.equal(conversation.submissions.length, 2);
    const delta = conversation.submissions[1]?.entry.model?.[0];
    assert.equal(typeof delta?.content, "string");
    const content = delta?.content as string;
    assert.equal(content.includes("Updated instructions from: AGENTS.md"), true);
    assert.equal(content.includes("Revised rule."), true);
    assert.equal(content.includes("Original rule."), false);
    assert.equal(
      content.includes("The following workspace instructions may be relevant"),
      false,
      "the placed baseline block is not repeated",
    );
    assert.equal((content.match(/<system-reminder>/g) ?? []).length, 1);
    const visibleBaselines = conversation.entries.filter((entry) => {
      const data = entry.data as Record<string, unknown> | undefined;
      return data?.["source"] === "agent-instructions" && data?.["baseline"] === true;
    });
    assert.equal(visibleBaselines.length, 1);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("the compose budget follows the session's selected model window", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "da-window-budget-"));
  try {
    // Over the pinned 65,536-byte budget, under a 1M-token window's 240,000.
    const rule = "R".repeat(100_000);
    await writeFile(join(workspace, "AGENTS.md"), rule);

    const wide = new FakeConversation();
    const wideInstructions = new InstructionsContext({
      config: DEFAULT_INSTRUCTIONS_CONFIG,
      userGlobalRoots: [],
      writer: fakeWriter(wide),
      sessionWindow: async () => 1_000_000,
    });
    await wideInstructions.ensureBeforeSubmit(wide as unknown as Conversation, workspace);
    const baseline = wide.submissions[0]?.entry.model?.[0]?.content;
    assert.equal(typeof baseline, "string");
    assert.equal(
      (baseline as string).includes(rule),
      true,
      "a 1M-token window fits the whole 100,000-byte file",
    );

    const unknown = new FakeConversation();
    const unknownInstructions = new InstructionsContext({
      config: DEFAULT_INSTRUCTIONS_CONFIG,
      userGlobalRoots: [],
      writer: fakeWriter(unknown),
      sessionWindow: async () => undefined,
    });
    await unknownInstructions.ensureBeforeSubmit(unknown as unknown as Conversation, workspace);
    const truncated = unknown.submissions[0]?.entry.model?.[0]?.content;
    assert.equal(typeof truncated, "string");
    assert.equal(
      (truncated as string).includes(rule),
      false,
      "an unknown window keeps the pinned 65,536-byte budget",
    );
    assert.equal((truncated as string).includes("truncated AGENTS.md from 100000 to "), true);
    assert.ok(Buffer.byteLength(truncated as string, "utf8") <= 65_536);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("the runtime snapshot retries once when a queued older snapshot is placed before the withdrawal", async () => {
  const { RuntimeContextSnapshot } = await import("./runtime-context.js");
  const { createPromptRegistry } = await import("@durable-agents/host-system-prompt");
  const { registerWorkingDirectoryContext } = await import("./working-directory.js");
  const prompt = createPromptRegistry();
  registerWorkingDirectoryContext(prompt);
  const conversation = new FakeConversation();
  const writer = fakeWriter(conversation);
  const snapshot = new RuntimeContextSnapshot({ prompt, writer });
  const target = conversation as unknown as Conversation;
  const first = await snapshot.ensure(target, "/workspace-one");
  assert.equal(typeof first, "string");
  assert.equal(conversation.submissions.length, 1);
  // A different cwd is a genuinely changed snapshot; the queued first one is placed by the
  // boundary exactly while it is withdrawn, so the stale draft is refused and the retry
  // admits the changed text once.
  conversation.abortOutcome = "settled";
  const changed = await snapshot.ensure(target, "/workspace-two");
  assert.equal(typeof changed, "string");
  assert.notEqual(changed, first);
  assert.equal(conversation.submissions.length, 2);
  assert.equal(conversation.entries.length, 1, "the placed first snapshot is visible");
  // Unchanged now: the visible snapshot is reused with no admission.
  assert.equal(await snapshot.ensure(target, "/workspace-two"), changed);
  assert.equal(conversation.submissions.length, 2);
});
