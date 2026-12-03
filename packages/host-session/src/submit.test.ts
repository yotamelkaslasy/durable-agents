import assert from "node:assert/strict";
import test from "node:test";
import type {
  Conversation,
  ConversationId,
  Submission,
  SubmissionId,
  SubmissionRecord,
} from "@earendil-works/pi-durable";
import type { HostConversationContext } from "./conversation-context.js";
import type {
  SessionContext,
  SessionPublisher,
  SessionRuntime,
  SessionViewReader,
  SubmitAdmission,
} from "./definition.js";
import { submitText } from "./submit.js";

const CONVERSATION = 7 as ConversationId;
const CTX = {} as SessionContext;

/** One document token, as far as the in-memory store needs it. */
type FakeDocToken = {
  readonly definition: {
    readonly kind: string;
    initial(): Record<string, unknown>;
  };
};

/** The harness surface `submitText` writes through, backed by an in-memory document map. */
class FakeRuntime {
  readonly docs = new Map<string, Record<string, unknown>>();

  async snapshot(
    token: FakeDocToken,
    id: ConversationId,
  ): Promise<Record<string, unknown> | undefined> {
    return this.docs.get(token.definition.kind + ":" + String(id));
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
    if (existing !== undefined) return existing;
    const created = token.definition.initial();
    this.docs.set(key, created);
    return created;
  }
}

/** The composition-root hooks the submit path reports through; every call is recorded. */
class FakePublisher {
  readonly calls: {
    readonly rememberTitle: string[];
    readonly rememberCommands: string[];
    readonly rememberStatus: string[];
    readonly rememberUsage: string[];
    readonly rememberMessageTimes: string[];
    readonly rememberTurnTimes: string[];
    readonly refreshSession: string[];
    refreshSessions: number;
    readonly noteRunStarted: { readonly id: string; readonly at: number }[];
    readonly noteRunSettled: string[];
    readonly noteSubmissionPending: { readonly id: string; readonly at: number }[];
    readonly taken: string[];
    readonly submitAdmissions: { readonly id: string; readonly admission: SubmitAdmission }[];
  } = {
    rememberTitle: [],
    rememberCommands: [],
    rememberStatus: [],
    rememberUsage: [],
    rememberMessageTimes: [],
    rememberTurnTimes: [],
    refreshSession: [],
    refreshSessions: 0,
    noteRunStarted: [],
    noteRunSettled: [],
    noteSubmissionPending: [],
    taken: [],
    submitAdmissions: [],
  };

  asPublisher(): SessionPublisher {
    return this as unknown as SessionPublisher;
  }

  async rememberTitle(id: ConversationId): Promise<void> {
    this.calls.rememberTitle.push(String(id));
  }

  async rememberCommands(id: ConversationId): Promise<void> {
    this.calls.rememberCommands.push(String(id));
  }

  async rememberStatus(id: ConversationId): Promise<void> {
    this.calls.rememberStatus.push(String(id));
  }

  async rememberUsage(id: ConversationId): Promise<void> {
    this.calls.rememberUsage.push(String(id));
  }

  async rememberMessageTimes(id: ConversationId): Promise<void> {
    this.calls.rememberMessageTimes.push(String(id));
  }

  async rememberTurnTimes(id: ConversationId): Promise<void> {
    this.calls.rememberTurnTimes.push(String(id));
  }

  refreshSession(id: ConversationId): void {
    this.calls.refreshSession.push(String(id));
  }

  refreshSessions(): void {
    this.calls.refreshSessions += 1;
  }

  noteRunStarted(id: ConversationId, at: number): void {
    this.calls.noteRunStarted.push({ id: String(id), at });
  }

  noteRunSettled(id: ConversationId): void {
    this.calls.noteRunSettled.push(String(id));
  }

  noteSubmissionPending(id: ConversationId, at: number): void {
    this.calls.noteSubmissionPending.push({ id: String(id), at });
  }

  noteSubmitAdmission(id: ConversationId, admission: SubmitAdmission): void {
    this.calls.submitAdmissions.push({ id: String(id), admission });
  }

  takePendingSubmission(id: ConversationId): number | undefined {
    this.calls.taken.push(String(id));
    return undefined;
  }
}

/** The runtime-context owner the submit path ensures before admission. */
class FakeConversationContext {
  readonly ensured: string[] = [];
  readonly resets: string[] = [];
  readonly zones: { readonly requestId: string; readonly zone: unknown }[] = [];
  readonly forgotten: string[] = [];
  readonly #order: string[];

  constructor(order: string[] = []) {
    this.#order = order;
  }

  asContext(): HostConversationContext {
    return this as unknown as HostConversationContext;
  }

  async ensureSessionContext(conversation: Conversation): Promise<void> {
    this.ensured.push(String(conversation.id));
    this.#order.push("ensure");
  }

  resetLoopHygiene(sessionId: string): void {
    this.resets.push(sessionId);
    this.#order.push("reset");
  }

  async recordSubmitZone(
    _conversation: Conversation,
    requestId: string,
    zone: unknown,
  ): Promise<void> {
    this.zones.push({ requestId, zone });
  }

  async forgetSubmitZone(_conversation: Conversation, requestId: string): Promise<void> {
    this.forgotten.push(requestId);
  }
}

/** The submission the fake admission returns; each call counts the wait. */
function submissionOf(
  record: SubmissionRecord,
  settled: SubmissionRecord,
  counts: { waits: number },
): Submission {
  return {
    id: record.id,
    status: async () => record,
    wait: async () => {
      counts.waits += 1;
      return settled;
    },
    abort: async () => "aborted",
  } as unknown as Submission;
}

/** The one conversation the submit path admits into; its commits share the fake store. */
class FakeConversation {
  readonly id = CONVERSATION;
  readonly drafts: {
    readonly type: string;
    readonly requestId?: string;
    readonly content?: unknown;
    readonly entry?: unknown;
    readonly whenBusy?: string;
  }[] = [];
  readonly #runtime: FakeRuntime;
  readonly #submission: Submission;
  readonly #order: string[];

  constructor(runtime: FakeRuntime, submission: Submission, order: string[] = []) {
    this.#runtime = runtime;
    this.#submission = submission;
    this.#order = order;
  }

  async submit(draft: {
    readonly type: string;
    readonly requestId?: string;
    readonly content?: unknown;
    readonly entry?: unknown;
    readonly whenBusy?: string;
  }): Promise<Submission> {
    this.drafts.push(draft);
    this.#order.push("submit");
    return this.#submission;
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: ConversationId) => Record<string, unknown>;
    }) => T | Promise<T>,
  ): Promise<T> {
    return this.#runtime.commit(change);
  }
}

function inputRecord(status: "queued" | "placed" | "done", entry?: number): SubmissionRecord {
  return {
    id: 42 as SubmissionId,
    conversationId: CONVERSATION,
    type: "input",
    status,
    ...(entry === undefined ? {} : { entry }),
  } as unknown as SubmissionRecord;
}

test("recovered submit admits exact archived image payload and original custom entry", async () => {
  const runtime = new FakeRuntime();
  const record = inputRecord("queued");
  const conversation = new FakeConversation(runtime, submissionOf(record, record, { waits: 0 }));
  const original = {
    id: 8,
    mode: "followUp",
    content: [
      { type: "text", text: "full original text" },
      { type: "image", data: "AQID", mimeType: "image/png" },
    ],
    entry: { kind: "original-input", data: { source: "human" } },
  } as unknown as NonNullable<Parameters<typeof submitText>[14]>;
  const result = await submitText(
    conversation as unknown as Conversation,
    CTX,
    "full original text",
    "recovery:8",
    runtime as unknown as SessionRuntime,
    new FakePublisher().asPublisher(),
    (async () => {
      throw new Error("no view on queued");
    }) as SessionViewReader,
    [],
    CTX,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    original,
  );
  assert.equal(result.status, "queued");
  assert.deepEqual(conversation.drafts[0]?.content, original.content);
  assert.deepEqual(conversation.drafts[0]?.entry, original.entry);
  assert.equal(conversation.drafts[0]?.whenBusy, original.mode);
  assert.equal(conversation.drafts[0]?.requestId, "recovery:8");
});

test("a queued admission writes the session facts and no run bracket", async () => {
  const runtime = new FakeRuntime();
  const counts = { waits: 0 };
  const record = inputRecord("queued");
  const conversation = new FakeConversation(runtime, submissionOf(record, record, counts));
  const publish = new FakePublisher();
  const zones = new FakeConversationContext();
  let viewsRead = 0;
  const viewReader = (async () => {
    viewsRead += 1;
    throw new Error("a queued admission reads no view");
  }) as unknown as SessionViewReader;

  const result = await submitText(
    conversation as unknown as Conversation,
    CTX,
    "queued prompt",
    "req-q",
    runtime as unknown as SessionRuntime,
    publish.asPublisher(),
    viewReader,
    [],
    CTX,
    "Europe/Paris",
    undefined,
    undefined,
    zones.asContext(),
  );

  assert.deepEqual(result, { submissionId: "42", status: "queued" });
  // The admission split is reported around the submission: the run observer reads it to
  // leave a run this path finalizes alone, and a queued input starts no run for it.
  assert.deepEqual(publish.calls.submitAdmissions, [
    { id: "7", admission: { phase: "admitting", requestId: "req-q" } },
    { id: "7", admission: { phase: "queued", requestId: "req-q", submissionId: "42" } },
  ]);
  // The pre-admission session facts exist for the input's eventual placement: the
  // context baseline, the title and the browser-zone record.
  assert.deepEqual(zones.ensured, ["7"]);
  assert.deepEqual(zones.zones, [{ requestId: "req-q", zone: "Europe/Paris" }]);
  assert.deepEqual(publish.calls.rememberTitle, ["7"]);
  assert.equal(runtime.docs.get("da.title:7")?.["title"], "queued prompt");
  assert.equal(conversation.drafts.length, 1);
  // No run bracket is claimed for it: no start clock, no running status, no pending mark,
  // no settlement, and no view read for a run this host does not own.
  assert.deepEqual(publish.calls.noteRunStarted, []);
  assert.deepEqual(publish.calls.noteSubmissionPending, []);
  assert.deepEqual(publish.calls.noteRunSettled, []);
  assert.deepEqual(publish.calls.rememberStatus, []);
  // No settle means no ledger re-read either.
  assert.deepEqual(publish.calls.rememberUsage, []);
  assert.equal(runtime.docs.has("da.session-status:7"), false);
  assert.equal(counts.waits, 0);
  assert.equal(viewsRead, 0);
  // The row is on the inbox: the open feed re-presents so the dock draws it. No list hint,
  // because no session-list fact changed.
  assert.deepEqual(publish.calls.refreshSession, ["7"]);
  // The only list hint is the new title, not the queue: a queued row is a view fact.
  assert.equal(publish.calls.refreshSessions, 1);
});

test("a queued submit clears the loop chain after the ensure and before admission", async () => {
  const runtime = new FakeRuntime();
  const counts = { waits: 0 };
  const record = inputRecord("queued");
  const order: string[] = [];
  const conversation = new FakeConversation(runtime, submissionOf(record, record, counts), order);
  const publish = new FakePublisher();
  const zones = new FakeConversationContext(order);

  await submitText(
    conversation as unknown as Conversation,
    CTX,
    "queued prompt",
    "req-reset",
    runtime as unknown as SessionRuntime,
    publish.asPublisher(),
    (async () => {
      throw new Error("a queued admission reads no view");
    }) as unknown as SessionViewReader,
    [],
    CTX,
    "Europe/Paris",
    undefined,
    undefined,
    zones.asContext(),
  );

  // The chain clears on the submit seam after the ensure returns and before the input is
  // admitted; a queued submission therefore still clears it (D2).
  assert.deepEqual(order, ["ensure", "reset", "submit"]);
  assert.deepEqual(zones.resets, [String(CONVERSATION)]);
});

test("a placed admission keeps the run bracket and finalizes the settlement", async () => {
  const runtime = new FakeRuntime();
  const counts = { waits: 0 };
  const placed = inputRecord("placed", 5);
  const settled = {
    ...placed,
    status: "done",
    answer: 6,
  } as unknown as SubmissionRecord;
  const conversation = new FakeConversation(runtime, submissionOf(placed, settled, counts));
  const publish = new FakePublisher();
  const zones = new FakeConversationContext();
  const view = {
    sessionId: "session-1",
    entries: [
      { id: "5", kind: "pi.user", text: "queued prompt" },
      { id: "6", kind: "pi.assistant", text: "answer", stopReason: "stop" },
    ],
  };
  const viewReader = (async () => view) as unknown as SessionViewReader;

  const result = await submitText(
    conversation as unknown as Conversation,
    CTX,
    "queued prompt",
    "req-p",
    runtime as unknown as SessionRuntime,
    publish.asPublisher(),
    viewReader,
    [],
    CTX,
    "Europe/Paris",
    undefined,
    undefined,
    zones.asContext(),
  );

  assert.deepEqual(result, { submissionId: "42", status: "done", answerText: "answer" });
  assert.equal(counts.waits, 1);
  // A placed input starts the run this path waits on, so the observer is told the run is
  // this host's and its input id, and never claims it.
  assert.deepEqual(publish.calls.submitAdmissions, [
    { id: "7", admission: { phase: "admitting", requestId: "req-p" } },
    { id: "7", admission: { phase: "placed", requestId: "req-p", submissionId: "42" } },
  ]);
  // The one observed run start and the submission instant it precedes.
  assert.equal(publish.calls.noteRunStarted.length, 1);
  assert.equal(publish.calls.noteSubmissionPending.length, 1);
  const runStartedAt = publish.calls.noteRunStarted[0]?.at;
  const submittedAt = publish.calls.noteSubmissionPending[0]?.at;
  assert.equal(typeof runStartedAt, "number");
  assert.equal(typeof submittedAt, "number");
  // The placed entry's durable submission time is the reader's submit instant, and the
  // Turn bracket opens at the observed run start.
  const times = runtime.docs.get("da.message-times:7") as {
    received: Record<string, number>;
  };
  assert.equal(times.received["5"], submittedAt);
  const brackets = runtime.docs.get("da.turn-times:7") as {
    brackets: Record<string, { openedAt: number }>;
  };
  assert.equal(brackets.brackets["5"]?.openedAt, runStartedAt);
  // The settlement states the run's end and leaves the completed reminder.
  const status = runtime.docs.get("da.session-status:7") as {
    status: string;
    completionUnread: boolean;
  };
  assert.equal(status.status, "completed");
  assert.equal(status.completionUnread, true);
  assert.deepEqual(publish.calls.noteRunSettled, ["7"]);
});

for (const failure of ["submit", "status"] as const) {
  test(`a failed ${failure} reports refusal without inventing a receipt`, async () => {
    const runtime = new FakeRuntime();
    const publish = new FakePublisher();
    const zones = new FakeConversationContext();
    const error = new Error(`${failure} failed`);
    const conversation = {
      id: CONVERSATION,
      submit: async () => {
        assert.deepEqual(publish.calls.submitAdmissions, [
          { id: "7", admission: { phase: "admitting", requestId: "req-f" } },
        ]);
        if (failure === "submit") throw error;
        return {
          status: async () => {
            throw error;
          },
        };
      },
    } as unknown as Conversation;
    await assert.rejects(
      submitText(
        conversation,
        CTX,
        "refused prompt",
        "req-f",
        runtime as unknown as SessionRuntime,
        publish.asPublisher(),
        async () => {
          throw new Error("a refusal reads no view");
        },
        [],
        CTX,
        undefined,
        undefined,
        undefined,
        zones.asContext(),
      ),
      error,
    );
    assert.deepEqual(publish.calls.submitAdmissions, [
      { id: "7", admission: { phase: "admitting", requestId: "req-f" } },
      { id: "7", admission: { phase: "refused" } },
    ]);
    assert.deepEqual(zones.forgotten, ["req-f"]);
    assert.deepEqual(publish.calls.noteRunStarted, []);
  });
}

test("a run succeeded by a live one writes running instead of its own end", async () => {
  const runtime = new FakeRuntime();
  const counts = { waits: 0 };
  const placed = inputRecord("placed", 5);
  const settled = {
    ...placed,
    status: "done",
    answer: 6,
  } as unknown as SubmissionRecord;
  const conversation = new FakeConversation(runtime, submissionOf(placed, settled, counts));
  const publish = new FakePublisher();
  const zones = new FakeConversationContext();
  // The final boundary placed a queued follow-up in the same commit that settled this run,
  // so a live successor already owns the rail's status.
  const view = {
    sessionId: "session-1",
    running: true,
    entries: [
      { id: "5", kind: "pi.user", text: "first prompt" },
      { id: "6", kind: "pi.assistant", text: "answer", stopReason: "stop" },
      { id: "7", kind: "pi.user", text: "follow-up" },
    ],
  };
  const viewReader = (async () => view) as unknown as SessionViewReader;

  const result = await submitText(
    conversation as unknown as Conversation,
    CTX,
    "first prompt",
    "req-s",
    runtime as unknown as SessionRuntime,
    publish.asPublisher(),
    viewReader,
    [],
    CTX,
    "Europe/Paris",
    undefined,
    undefined,
    zones.asContext(),
  );

  assert.equal(result.status, "done");
  // The live successor owns the status; this run's end would show a finished run while one
  // is working. No completed reminder is left either: the successor's running clears it.
  const status = runtime.docs.get("da.session-status:7") as {
    status: string;
    completionUnread: boolean;
  };
  assert.equal(status.status, "running");
  assert.equal(status.completionUnread, false);
  // This run's own Turn bracket is still recorded: the run did settle.
  const brackets = runtime.docs.get("da.turn-times:7") as {
    brackets: Record<string, { openedAt: number; closedAt: number }>;
  };
  assert.equal(typeof brackets.brackets["5"]?.closedAt, "number");
});
