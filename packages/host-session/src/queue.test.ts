import assert from "node:assert/strict";
import test from "node:test";
import type { SessionQueueAction } from "@durable-agents/contracts";
import {
  type Conversation,
  type ConversationId,
  type InboxItem,
  type LiveState,
  type Submission,
  type SubmissionId,
  type SubmissionRecord,
  type TaskId,
} from "@earendil-works/pi-durable";
import type { HostConversationContext } from "./conversation-context.js";
import type { SessionContext, SessionPublisher, SessionRuntime } from "./definition.js";
import { QueueItemNotFoundError, SteerUnavailableError } from "./errors.js";
import { updateQueueCommand } from "./queue.js";

const CONVERSATION = 7 as ConversationId;
const CTX = {} as SessionContext;

/** One fake submission: the record it reports and the withdrawal outcome it settles. */
type FakeSubmissionFacts = {
  readonly id: number;
  readonly requestId?: string;
  readonly abort: "aborted" | "already_placed" | "settled";
};

/** One document token, as far as the in-memory store needs it. */
type FakeDocToken = {
  readonly definition: {
    readonly kind: string;
    initial(): Record<string, unknown>;
  };
};

/** The harness surface the queue command reads and writes, backed by an in-memory document map. */
class FakeRuntime {
  readonly docs = new Map<string, unknown>();
  readonly submissions = new Map<number, Submission>();
  abortCalls = 0;

  setInbox(items: readonly InboxItem[]): void {
    this.docs.set("pi.inbox:" + String(CONVERSATION), { items });
  }

  setLive(running: boolean): void {
    if (!running) {
      this.docs.delete("pi.live:" + String(CONVERSATION));
      return;
    }
    const live: LiveState = { run: { taskId: 1 as TaskId, inputs: [], turns: 0 } };
    this.docs.set("pi.live:" + String(CONVERSATION), live);
  }

  setSubmission(facts: FakeSubmissionFacts): void {
    const record = {
      id: facts.id as SubmissionId,
      conversationId: CONVERSATION,
      type: "input",
      status: "queued",
      ...(facts.requestId === undefined ? {} : { requestId: facts.requestId }),
    } as unknown as SubmissionRecord;
    const submission = {
      id: record.id,
      status: async () => record,
      wait: async () => {
        throw new Error("a withdrawn row never settles in these tests");
      },
      abort: async () => {
        this.abortCalls += 1;
        return facts.abort;
      },
    } as unknown as Submission;
    this.submissions.set(facts.id, submission);
  }

  async snapshot(
    token: { readonly definition: { readonly kind: string } },
    id: ConversationId,
  ): Promise<unknown> {
    return this.docs.get(token.definition.kind + ":" + String(id));
  }

  async submission(id: SubmissionId): Promise<Submission | undefined> {
    return this.submissions.get(Number(id));
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: ConversationId) => Record<string, unknown>;
    }) => T | Promise<T>,
  ): Promise<T> {
    return change({ doc: (token, id) => this.docFor(token, id) });
  }

  docFor(token: FakeDocToken, id: ConversationId): Record<string, unknown> {
    const key = token.definition.kind + ":" + String(id);
    const existing = this.docs.get(key);
    if (existing !== undefined) return existing as Record<string, unknown>;
    const created = token.definition.initial();
    this.docs.set(key, created);
    return created;
  }
}

/** One record a replacement submission reports: the entry exists once it is placed. */
function replacementRecord(
  status: "queued" | "placed" | "done" | "unanswered",
  entry?: number,
): SubmissionRecord {
  return {
    id: 90 as SubmissionId,
    conversationId: CONVERSATION,
    type: "input",
    status,
    ...(entry === undefined ? {} : { entry }),
  } as unknown as SubmissionRecord;
}

/**
 * One replacement submission's handle: the record `status` answers (queued when the
 * command returns) and the settled record `wait` resolves after. A replacement that was
 * withdrawn before placement settles `unanswered` with no entry, as Pi's abort does.
 */
function replacementOf(options: {
  readonly reports: SubmissionRecord;
  readonly settlesWith?: SubmissionRecord;
}): { readonly submission: Submission; readonly waits: { count: number } } {
  const waits = { count: 0 };
  const settled = options.settlesWith ?? replacementRecord("unanswered");
  const submission = {
    id: options.reports.id,
    status: async () => options.reports,
    wait: async () => {
      waits.count += 1;
      return settled;
    },
    abort: async () => "aborted",
  } as unknown as Submission;
  return { submission, waits };
}

/** The conversation surface the command submits and commits through. */
class FakeConversation {
  readonly id = CONVERSATION;
  readonly submitted: {
    readonly type: "input";
    readonly content: unknown;
    readonly whenBusy?: string;
    readonly requestId?: string;
  }[] = [];
  readonly #runtime: FakeRuntime;
  readonly #replacement: Submission;

  constructor(runtime: FakeRuntime, replacement?: Submission) {
    this.#runtime = runtime;
    this.#replacement =
      replacement ?? replacementOf({ reports: replacementRecord("queued") }).submission;
  }

  async submit(draft: {
    readonly type: "input";
    readonly content: unknown;
    readonly whenBusy?: string;
    readonly requestId?: string;
  }): Promise<Submission> {
    this.submitted.push(draft);
    return this.#replacement;
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: ConversationId) => Record<string, unknown>;
    }) => T | Promise<T>,
  ): Promise<T> {
    return this.#runtime.commit(change);
  }
}

function publisherOf(): {
  readonly publish: SessionPublisher;
  readonly refreshes: string[];
  readonly messageTimes: string[];
} {
  const refreshes: string[] = [];
  const messageTimes: string[] = [];
  const publish = {
    refreshSession: (id: ConversationId) => refreshes.push(String(id)),
    refreshSessions: () => {},
    rememberTitle: async () => {},
    rememberCommands: async () => {},
    rememberStatus: async () => {},
    rememberUsage: async () => {},
    rememberMessageTimes: async (id: ConversationId) => {
      messageTimes.push(String(id));
    },
    rememberTurnTimes: async () => {},
    noteRunStarted: () => {},
    noteRunSettled: () => {},
    noteSubmissionPending: () => {},
    takePendingSubmission: () => undefined,
  } as unknown as SessionPublisher;
  return { publish, refreshes, messageTimes };
}

function zonesOf(): {
  readonly conversationContext: HostConversationContext;
  readonly forgotten: string[];
  readonly resets: string[];
} {
  const forgotten: string[] = [];
  const resets: string[] = [];
  const conversationContext = {
    forgetSubmitZone: async (_conversation: Conversation, requestId: string) => {
      forgotten.push(requestId);
    },
    resetLoopHygiene: (sessionId: string) => {
      resets.push(sessionId);
    },
  } as unknown as HostConversationContext;
  return { conversationContext, forgotten, resets };
}

/** Lets the command's background settlement observation run to completion. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function queuedItem(id: number, mode: "steer" | "followUp", content: unknown): InboxItem {
  return { id: id as SubmissionId, mode, content } as unknown as InboxItem;
}

function writeItem(id: number): InboxItem {
  return {
    id: id as SubmissionId,
    mode: "write",
    entry: { kind: "app.note" },
  } as unknown as InboxItem;
}

async function run(
  fake: FakeRuntime,
  conversation: FakeConversation,
  itemId: string,
  action: SessionQueueAction,
  zones: ReturnType<typeof zonesOf> = zonesOf(),
  publish: ReturnType<typeof publisherOf> = publisherOf(),
): Promise<{
  readonly refreshes: string[];
  readonly forgotten: string[];
  readonly resets: string[];
}> {
  await updateQueueCommand(
    fake as unknown as SessionRuntime,
    CTX,
    conversation as unknown as Conversation,
    itemId,
    action,
    { publish: publish.publish, conversationContext: zones.conversationContext },
  );
  return { refreshes: publish.refreshes, forgotten: zones.forgotten, resets: zones.resets };
}

test("an unknown queued id refuses queue-item-not-found without touching the harness", async () => {
  const fake = new FakeRuntime();
  const conversation = new FakeConversation(fake);
  const zones = zonesOf();
  await assert.rejects(
    () => run(fake, conversation, "99", { kind: "remove" }, zones),
    (error: unknown) => error instanceof QueueItemNotFoundError && error.message.includes("99"),
  );
  assert.equal(fake.abortCalls, 0);
  assert.deepEqual(conversation.submitted, []);
  // The arm was never reached, so no reader input was admitted and nothing cleared.
  assert.deepEqual(zones.resets, []);
});

test("a display-only write is not a queued row", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([writeItem(3)]);
  fake.setSubmission({ id: 3, abort: "aborted" });
  await assert.rejects(
    () => run(fake, new FakeConversation(fake), "3", { kind: "remove" }),
    (error: unknown) => error instanceof QueueItemNotFoundError,
  );
  assert.equal(fake.abortCalls, 0);
});

test("remove withdraws the row and drops the browser zone it will never claim", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(11, "followUp", "hello")]);
  fake.setSubmission({ id: 11, requestId: "req-11", abort: "aborted" });
  const conversation = new FakeConversation(fake);
  const result = await run(fake, conversation, "11", { kind: "remove" });
  assert.equal(fake.abortCalls, 1);
  assert.deepEqual(result.forgotten, ["req-11"]);
  assert.deepEqual(result.refreshes, [String(CONVERSATION)]);
  assert.deepEqual(conversation.submitted, []);
  // A removal is not admitted reader input: only steer and edit clear the chain.
  assert.deepEqual(result.resets, []);
});

test("an id whose placement won the race is no longer pending", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(12, "followUp", "hello")]);
  fake.setSubmission({ id: 12, requestId: "req-12", abort: "already_placed" });
  const zones = zonesOf();
  const publish = publisherOf();
  await assert.rejects(
    () => run(fake, new FakeConversation(fake), "12", { kind: "remove" }, zones, publish),
    (error: unknown) => error instanceof QueueItemNotFoundError,
  );
  // A placed input claimed its zone already; the refusal writes and re-presents nothing.
  assert.deepEqual(zones.forgotten, []);
  assert.deepEqual(publish.refreshes, []);
});

test("a steer with no live run is refused before anything is withdrawn", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(13, "followUp", "hold on")]);
  fake.setSubmission({ id: 13, requestId: "req-13", abort: "aborted" });
  fake.setLive(false);
  const conversation = new FakeConversation(fake);
  const zones = zonesOf();
  await assert.rejects(
    () => run(fake, conversation, "13", { kind: "steer" }, zones),
    (error: unknown) => error instanceof SteerUnavailableError,
  );
  assert.equal(fake.abortCalls, 0);
  assert.deepEqual(conversation.submitted, []);
  // A refused steer still clears: the reset is the arm's first statement.
  assert.deepEqual(zones.resets, [String(CONVERSATION)]);
});

test("steer withdraws the row and re-submits its content as a steer", async () => {
  const fake = new FakeRuntime();
  const content = [
    { type: "text", text: "also run the tests" },
    { type: "image", data: "AAAA", mimeType: "image/png" },
  ];
  fake.setInbox([queuedItem(14, "followUp", content)]);
  fake.setSubmission({ id: 14, requestId: "req-14", abort: "aborted" });
  fake.setLive(true);
  const conversation = new FakeConversation(fake);
  const result = await run(fake, conversation, "14", { kind: "steer" });
  assert.equal(fake.abortCalls, 1);
  assert.deepEqual(result.refreshes, [String(CONVERSATION)]);
  // The replacement is a new submission: a derived request id, the row content
  // (attachments included) and the steer placement mode.
  assert.deepEqual(conversation.submitted, [
    { type: "input", content, whenBusy: "steer", requestId: "req-14:requeue-steer" },
  ]);
  // The withdrawn input keeps its browser zone: the re-submitted entry will claim it.
  assert.deepEqual(result.forgotten, []);
  assert.deepEqual(result.resets, [String(CONVERSATION)]);
});

test("edit withdraws the row and re-submits the new text at its own placement mode", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(15, "followUp", "old text")]);
  fake.setSubmission({ id: 15, requestId: "req-15", abort: "aborted" });
  const conversation = new FakeConversation(fake);
  const result = await run(fake, conversation, "15", { kind: "edit", text: "new text" });
  assert.equal(fake.abortCalls, 1);
  assert.deepEqual(result.refreshes, [String(CONVERSATION)]);
  assert.deepEqual(conversation.submitted, [
    { type: "input", content: "new text", whenBusy: "followUp", requestId: "req-15:requeue-edit" },
  ]);
  assert.deepEqual(result.resets, [String(CONVERSATION)]);
});

test("an edit whose withdrawal lost the race has already cleared the chain", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(21, "followUp", "old text")]);
  // A boundary placed the row first: the replacement is refused as no longer pending,
  // after the arm's reset ran.
  fake.setSubmission({ id: 21, requestId: "req-21", abort: "already_placed" });
  const zones = zonesOf();
  await assert.rejects(
    () => run(fake, new FakeConversation(fake), "21", { kind: "edit", text: "new" }, zones),
    (error: unknown) => error instanceof QueueItemNotFoundError,
  );
  assert.deepEqual(zones.resets, [String(CONVERSATION)]);
});

test("edit keeps a steer row a steer", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(16, "steer", "old text")]);
  fake.setSubmission({ id: 16, requestId: "req-16", abort: "aborted" });
  const conversation = new FakeConversation(fake);
  await run(fake, conversation, "16", { kind: "edit", text: "new text" });
  assert.equal(conversation.submitted[0]?.whenBusy, "steer");
});

test("a second edit derives a fresh request id from the re-submitted row", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(17, "followUp", "first edit")]);
  fake.setSubmission({ id: 17, requestId: "req-17:requeue-edit", abort: "aborted" });
  const conversation = new FakeConversation(fake);
  await run(fake, conversation, "17", { kind: "edit", text: "second edit" });
  assert.equal(conversation.submitted[0]?.requestId, "req-17:requeue-edit:requeue-edit");
});
test("steer records the replacement's submit instant against the entry it is placed as", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(18, "followUp", "also run the tests")]);
  fake.setSubmission({ id: 18, requestId: "req-18", abort: "aborted" });
  fake.setLive(true);
  // The steer joins the live run: it is queued when the command returns and its
  // settlement names the entry a boundary placed it as.
  const { submission, waits } = replacementOf({
    reports: replacementRecord("queued"),
    settlesWith: replacementRecord("done", 71),
  });
  const conversation = new FakeConversation(fake, submission);
  const publish = publisherOf();
  const before = Date.now();
  await run(fake, conversation, "18", { kind: "steer" }, zonesOf(), publish);
  const after = Date.now();
  await flush();
  assert.equal(waits.count, 1);
  const times = fake.docs.get("da.message-times:7") as {
    received: Record<string, number>;
  };
  // The clock is keyed by the placed `pi.user` entry, not by the submission id, and it is
  // the reader's steer instant (never the placement's or the settlement's).
  const at = times.received["71"];
  assert.ok(typeof at === "number");
  assert.equal(at >= before && at <= after, true);
  assert.equal(times.received["18"], undefined);
  assert.deepEqual(publish.messageTimes, ["7"]);
});

test("a steer placed as the run ended records its clock before the command returns", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(19, "followUp", "steer quickly")]);
  fake.setSubmission({ id: 19, requestId: "req-19", abort: "aborted" });
  fake.setLive(true);
  // The run settled between the liveness check and the re-submit: this replacement places
  // its entry at once and starts a run no submit path waits on.
  const { submission, waits } = replacementOf({ reports: replacementRecord("placed", 72) });
  const conversation = new FakeConversation(fake, submission);
  const publish = publisherOf();
  const before = Date.now();
  await run(fake, conversation, "19", { kind: "steer" }, zonesOf(), publish);
  const after = Date.now();
  assert.equal(waits.count, 0);
  const times = fake.docs.get("da.message-times:7") as {
    received: Record<string, number>;
  };
  const at = times.received["72"];
  assert.ok(typeof at === "number");
  assert.equal(at >= before && at <= after, true);
  assert.deepEqual(publish.messageTimes, ["7"]);
});

test("a steer withdrawn before placement writes no clock", async () => {
  const fake = new FakeRuntime();
  fake.setInbox([queuedItem(20, "followUp", "never mind")]);
  fake.setSubmission({ id: 20, requestId: "req-20", abort: "aborted" });
  fake.setLive(true);
  const { submission } = replacementOf({
    reports: replacementRecord("queued"),
    settlesWith: replacementRecord("unanswered"),
  });
  const conversation = new FakeConversation(fake, submission);
  const publish = publisherOf();
  await run(fake, conversation, "20", { kind: "steer" }, zonesOf(), publish);
  await flush();
  // Absent, not invented: a replacement that never placed an entry has no clock to record.
  assert.equal(fake.docs.has("da.message-times:7"), false);
  assert.deepEqual(publish.messageTimes, []);
});
