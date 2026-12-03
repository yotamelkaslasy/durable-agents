import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AGENT_MESSAGE_ENTRY_KIND,
  AGENT_MESSAGE_SOURCE,
  NOTICE_FORM,
  NOTICE_PRODUCER,
  RELAY_FORM,
  SUBAGENT_SETTLED_ENTRY_KIND,
  SUBAGENT_SETTLED_SOURCE,
} from "@durable-agents/contracts";
import type { EntryId, TaskId } from "@earendil-works/pi-durable";
import { SubagentManager } from "./manager.js";
import {
  SubagentError,
  type ChildCreation,
  type ChildRunOutcome,
  type SubagentChild,
  type SubagentErrorCode,
  type SubagentFacts,
  type SubagentNoticeDraft,
  type SubagentPorts,
  type SubagentRow,
  type SubagentScope,
  type SubagentStartSpec,
} from "./types.js";

/** A promise another step completes. */
function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** One submitted child run the test settles explicitly. */
interface FakeRun {
  readonly child: SubagentChild;
  readonly prompt: string;
  readonly outcome: {
    readonly promise: Promise<ChildRunOutcome>;
    resolve(value: ChildRunOutcome): void;
  };
}

/** The host ports, faked: every call is recorded and every failure is injectable. */
class FakePorts implements SubagentPorts {
  readonly creations: ChildCreation[] = [];
  readonly runs: FakeRun[] = [];
  readonly notices: SubagentNoticeDraft[] = [];
  readonly aborts: { readonly child: SubagentChild; readonly reason: string | undefined }[] = [];
  readonly interrupts: string[] = [];
  readonly rowCalls: { readonly callerSessionId: string; readonly scope: SubagentScope }[] = [];
  readonly seedCalls: string[] = [];
  readonly factsById = new Map<string, SubagentFacts>();
  readonly publicIds = new Map<string, string>();
  readonly roots = new Map<string, string>();
  readonly seeds = new Map<string, EntryId>();
  readonly unresolvedConversations = new Set<string>();
  /** The state `steerState` answers per submission id; absent reads as `missed`. */
  readonly steerStates = new Map<string, "consumed" | "missed">();
  steerError: Error | undefined;
  rows: readonly SubagentRow[] = [];
  createError: Error | undefined;
  startError: Error | undefined;
  awaitIdleError: Error | undefined;
  deliverError: Error | undefined;
  abortError: Error | undefined;
  maxDepthValue = 2;
  maxActiveValue = 8;
  readonly maxDepth = (): number => this.maxDepthValue;
  readonly maxActiveSubagents = (): number => this.maxActiveValue;

  async createChild(input: ChildCreation): Promise<SubagentChild> {
    if (this.createError !== undefined) throw this.createError;
    this.creations.push(input);
    const index = this.creations.length;
    return { sessionId: `child-${index}`, conversationId: String(100 + index) };
  }

  async startChild(child: SubagentChild, prompt: string): Promise<ChildRunOutcome> {
    if (this.startError !== undefined) throw this.startError;
    const outcome = deferred<ChildRunOutcome>();
    this.runs.push({ child, prompt, outcome });
    return await outcome.promise;
  }

  async awaitIdle(): Promise<void> {
    if (this.awaitIdleError !== undefined) throw this.awaitIdleError;
  }

  async abortChild(child: SubagentChild, reason?: string): Promise<void> {
    this.aborts.push({ child, reason });
    const run = this.runs.find((candidate) => candidate.child.sessionId === child.sessionId);
    run?.outcome.resolve({ answer: "", status: "unanswered", reason: "aborted", aborted: true });
    if (this.abortError !== undefined) throw this.abortError;
  }

  async deliverNotice(draft: SubagentNoticeDraft): Promise<{ readonly submissionId: string }> {
    if (this.deliverError !== undefined) throw this.deliverError;
    this.notices.push(draft);
    return { submissionId: `submission-${this.notices.length}` };
  }

  async steerState(input: {
    readonly targetSessionId: string;
    readonly submissionId: string;
  }): Promise<"consumed" | "missed"> {
    if (this.steerError !== undefined) throw this.steerError;
    return this.steerStates.get(input.submissionId) ?? "missed";
  }

  async sessionIdOf(conversationId: string): Promise<string | undefined> {
    if (this.unresolvedConversations.has(conversationId)) return undefined;
    return this.publicIds.get(conversationId) ?? `session-${conversationId}`;
  }

  async facts(sessionId: string): Promise<SubagentFacts | undefined> {
    return this.factsById.get(sessionId);
  }

  async rootOf(sessionId: string): Promise<string> {
    return this.roots.get(sessionId) ?? sessionId;
  }

  async forkSeedAt(parentSessionId: string): Promise<EntryId | undefined> {
    this.seedCalls.push(parentSessionId);
    return this.seeds.get(parentSessionId);
  }

  async interruptRun(sessionId: string): Promise<"requested" | "not-running"> {
    this.interrupts.push(sessionId);
    return "requested";
  }

  async listRows(input: {
    readonly callerSessionId: string;
    readonly scope: SubagentScope;
  }): Promise<readonly SubagentRow[]> {
    this.rowCalls.push(input);
    return this.rows;
  }
}

/** A fake host with one top-level parent session, "parent-1", for conversation "1". */
function basePorts(): FakePorts {
  const ports = new FakePorts();
  ports.publicIds.set("1", "parent-1");
  ports.factsById.set("parent-1", { sessionId: "parent-1", delegationDepth: 0, running: true });
  return ports;
}

function spec(overrides: Partial<SubagentStartSpec> = {}): SubagentStartSpec {
  return {
    provider: "spawn",
    label: "research",
    prompt: "investigate the report",
    parentConversationId: "1",
    ownerTaskId: 1 as TaskId,
    delivery: "parent",
    ...overrides,
  };
}

function managerFor(ports: FakePorts): {
  readonly manager: SubagentManager;
  readonly reported: unknown[];
} {
  const reported: unknown[] = [];
  const manager = new SubagentManager({
    ports,
    onReport: (error) => {
      reported.push(error);
    },
  });
  return { manager, reported };
}

/** Settle the nth submitted run with the given outcome. */
function finish(ports: FakePorts, index: number, outcome: ChildRunOutcome): void {
  const run = ports.runs[index];
  assert.ok(run !== undefined, `run ${index} was submitted`);
  run.outcome.resolve(outcome);
}

/** An assert.rejects predicate for one typed manager failure. */
function failure(code: SubagentErrorCode): (error: unknown) => boolean {
  return (error) => error instanceof SubagentError && error.code === code;
}

function fact(overrides: Partial<SubagentFacts> & Pick<SubagentFacts, "sessionId">): SubagentFacts {
  return { delegationDepth: 0, running: false, ...overrides };
}

test("a spawn start resolves the parent id and creates a depth+1 child with the guided prompt", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec({ cwd: "/work/project" }));

  assert.equal(activation.childId, "child-1");
  const creation = ports.creations[0];
  assert.ok(creation !== undefined, "the host created one child");
  assert.deepEqual(creation, {
    parentSessionId: "parent-1",
    parentConversationId: "1",
    ownerTaskId: 1,
    provider: "spawn",
    label: "research",
    name: "agent-1",
    cwd: "/work/project",
    depth: 1,
  });
  assert.equal("seedAt" in creation, false);
  assert.equal(ports.seedCalls.length, 0);

  const run = ports.runs[0];
  assert.ok(run !== undefined, "the child's task was submitted");
  assert.ok(run.prompt.startsWith('investigate the report\n\nYour parent agent id is "parent-1".'));
  assert.ok(
    run.prompt.includes(
      'send_message({ agent_id: "parent-1", message: "<self-contained result>" })',
    ),
  );
  assert.ok(run.prompt.includes("does not automatically receive your transcript"));
});

test("a read-only child is told its final message is the result, not send_message", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  await manager.startActivation(spec({ toolPolicy: "read-only" }));

  const run = ports.runs[0];
  assert.ok(run !== undefined, "the child's task was submitted");
  assert.ok(run.prompt.startsWith("investigate the report\n\n"));
  assert.ok(run.prompt.includes('Your parent agent id is "parent-1".'));
  assert.equal(run.prompt.includes("send_message"), false);
  assert.ok(run.prompt.includes("as your final message"));
});

test("an orchestrator child keeps send_message and gets the labeled reply contract", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  await manager.startActivation(spec({ toolPolicy: "orchestrator" }));

  const run = ports.runs[0];
  assert.ok(run !== undefined, "the child's task was submitted");
  assert.ok(run.prompt.startsWith("investigate the report\n\n"));
  assert.ok(run.prompt.includes('Your parent agent id is "parent-1".'));
  assert.ok(run.prompt.includes("You have `send_message`"));
  assert.ok(run.prompt.includes("`Status:`"));
  assert.ok(run.prompt.includes("`Path:`"));
  assert.ok(run.prompt.includes("`Summary:`"));
  assert.ok(run.prompt.includes("`Objections:`"));
  assert.ok(run.prompt.includes("`Not run:`"));
  assert.equal(run.prompt.includes("no messaging tools"), false);
});

test("a start spec's tool policy reaches the host child creation", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);

  await manager.startActivation(spec({ toolPolicy: "read-only" }));
  assert.equal(ports.creations[0]?.toolPolicy, "read-only");

  await manager.startActivation(spec());
  assert.equal(Object.hasOwn(ports.creations[1] ?? {}, "toolPolicy"), false);
});

test("a start spec's definition selection reaches the host child creation unchanged", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);

  await manager.startActivation(
    spec({ definition: { id: "reviewer", model: "vendor/cheap-reviewer" } }),
  );
  // The manager forwards the selection as handed to it; resolution belongs to the host.
  assert.deepEqual(ports.creations[0]?.definition, {
    id: "reviewer",
    model: "vendor/cheap-reviewer",
  });

  // A definition without a declared model still forwards its id; the host inherits the model.
  await manager.startActivation(spec({ definition: { id: "reviewer" } }));
  assert.deepEqual(ports.creations[1]?.definition, { id: "reviewer" });
  assert.equal(Object.hasOwn(ports.creations[1]?.definition ?? {}, "model"), false);

  // A generic start carries no selection at all.
  await manager.startActivation(spec());
  assert.equal(Object.hasOwn(ports.creations[2] ?? {}, "definition"), false);
});

test("the manager forwards both independent instruction fields without interpreting them", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  await manager.startActivation(spec({ instructions: "Stored persona", omitInstructions: true }));
  assert.equal(ports.creations[0]?.instructions, "Stored persona");
  assert.equal(ports.creations[0]?.omitInstructions, true);
  assert.ok(ports.runs[0]?.prompt.startsWith("investigate the report\n\nYour parent agent id"));
  assert.equal(ports.runs[0]?.prompt.includes("Stored persona"), false);

  await manager.startActivation(spec({ omitInstructions: true }));
  assert.equal(Object.hasOwn(ports.creations[1] ?? {}, "instructions"), false);
  assert.equal(ports.creations[1]?.omitInstructions, true);
  await manager.startActivation(spec({ instructions: "Stored only" }));
  assert.equal(ports.creations[2]?.instructions, "Stored only");
  assert.equal(Object.hasOwn(ports.creations[2] ?? {}, "omitInstructions"), false);
  await manager.startActivation(spec({ provider: "fork" }));
  assert.equal(Object.hasOwn(ports.creations[3] ?? {}, "instructions"), false);
  assert.equal(Object.hasOwn(ports.creations[3] ?? {}, "omitInstructions"), false);
});

test("start generates agent-N names per parent and accepts a supplied name", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);

  const first = await manager.startActivation(spec());
  const second = await manager.startActivation(spec());
  assert.equal(first.name, "agent-1");
  assert.equal(second.name, "agent-2");
  assert.deepEqual(
    ports.creations.map((creation) => creation.name),
    ["agent-1", "agent-2"],
  );

  // A sibling top-level parent has its own namespace.
  ports.publicIds.set("2", "parent-2");
  ports.factsById.set("parent-2", fact({ sessionId: "parent-2", running: true }));
  const other = await manager.startActivation(spec({ parentConversationId: "2" }));
  assert.equal(other.name, "agent-1");

  const named = await manager.startActivation(spec({ name: "reviewer" }));
  assert.equal(named.name, "reviewer");
  assert.equal(ports.creations.at(-1)?.name, "reviewer");
});

test("a supplied name is validated and a taken sibling name is refused before creation", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);

  await assert.rejects(
    manager.startActivation(spec({ name: "Lead" })),
    failure("AGENT_NAME_INVALID"),
  );
  await assert.rejects(
    manager.startActivation(spec({ name: "with space" })),
    failure("AGENT_NAME_INVALID"),
  );
  assert.equal(ports.creations.length, 0);

  ports.rows = [row({ id: "child-9", name: "reviewer", parentSessionId: "parent-1" })];
  await assert.rejects(
    manager.startActivation(spec({ name: "reviewer" })),
    failure("AGENT_NAME_TAKEN"),
  );
  assert.equal(ports.creations.length, 0);

  // A refused start releases the slot it reserved, so the next start still admits.
  const started = await manager.startActivation(spec());
  assert.equal(started.name, "agent-1");
});

test("a root-relative path or a bare name addresses a descendant", async () => {
  const ports = basePorts();
  ports.rows = [
    row({
      id: "grandchild-1",
      name: "checker",
      path: "reviewer/checker",
      parentSessionId: "child-1",
    }),
  ];
  const { manager } = managerFor(ports);

  assert.equal(
    await manager.interrupt({ callerConversationId: "1", targetAgentId: "reviewer/checker" }),
    "accepted",
  );
  assert.equal(
    await manager.interrupt({ callerConversationId: "1", targetAgentId: "checker" }),
    "accepted",
  );
  assert.deepEqual(ports.interrupts, ["grandchild-1", "grandchild-1"]);
});

test("an ambiguous bare name is refused and path or id is required", async () => {
  const ports = basePorts();
  ports.rows = [
    row({ id: "child-1", name: "checker", path: "alpha/checker", parentSessionId: "parent-1" }),
    row({ id: "child-2", name: "checker", path: "beta/checker", parentSessionId: "parent-1" }),
  ];
  const { manager } = managerFor(ports);

  await assert.rejects(
    manager.interrupt({ callerConversationId: "1", targetAgentId: "checker" }),
    failure("CHILD_UNAVAILABLE"),
  );
  assert.equal(
    await manager.interrupt({ callerConversationId: "1", targetAgentId: "beta/checker" }),
    "accepted",
  );
  assert.deepEqual(ports.interrupts, ["child-2"]);
});

test("the child depth is the parent's durable depth + 1 and the live cap refuses before creation", async () => {
  const ports = basePorts();
  ports.factsById.set(
    "parent-1",
    fact({ sessionId: "parent-1", delegationDepth: 2, running: true }),
  );
  ports.maxDepthValue = 2;
  const { manager } = managerFor(ports);

  await assert.rejects(manager.startActivation(spec()), failure("SUBAGENT_DEPTH_EXCEEDED"));
  assert.equal(ports.creations.length, 0);

  // The cap is read live at every start: raising it admits the same parent.
  ports.maxDepthValue = 3;
  await manager.startActivation(spec());
  assert.equal(ports.creations[0]?.depth, 3);
});

test("capacity is one pool per root tree and frees when a child settles", async () => {
  const ports = basePorts();
  ports.maxActiveValue = 1;
  const { manager } = managerFor(ports);

  const first = await manager.startActivation(spec());
  await assert.rejects(manager.startActivation(spec()), failure("ACTIVATION_LIMIT_REACHED"));
  assert.equal(ports.creations.length, 1);

  // A sibling top-level session is a different root, so it has its own pool.
  ports.publicIds.set("2", "parent-2");
  ports.factsById.set("parent-2", fact({ sessionId: "parent-2", running: true }));
  const other = await manager.startActivation(spec({ parentConversationId: "2" }));
  assert.equal(other.childId, "child-2");

  finish(ports, 0, { answer: "done", status: "done" });
  await first.result;
  const again = await manager.startActivation(spec());
  assert.equal(again.childId, "child-3");
});

test("a descendant parent shares its root tree's capacity pool", async () => {
  const ports = basePorts();
  ports.maxActiveValue = 1;
  const { manager } = managerFor(ports);
  await manager.startActivation(spec());

  // The child itself delegates: its root walks back to the top-level parent.
  ports.publicIds.set("child-1", "child-1");
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  ports.roots.set("child-1", "parent-1");
  await assert.rejects(
    manager.startActivation(spec({ parentConversationId: "child-1" })),
    failure("ACTIVATION_LIMIT_REACHED"),
  );
  assert.equal(ports.creations.length, 1);
});

test("a completed child resolves its result and notifies the parent with the settlement notice", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  ports.factsById.set("child-1", {
    sessionId: "child-1",
    parentId: "parent-1",
    delegationDepth: 1,
    running: true,
  });

  finish(ports, 0, { answer: "Found the bug.", status: "done" });
  assert.deepEqual(await activation.result, { output: "Found the bug.", stopReason: "completed" });

  const summary =
    "Background subagent agent-1 finished and will do no further work unless you send it more.";
  assert.deepEqual(ports.notices, [
    {
      targetSessionId: "parent-1",
      entryKind: SUBAGENT_SETTLED_ENTRY_KIND,
      source: SUBAGENT_SETTLED_SOURCE,
      producer: NOTICE_PRODUCER,
      form: NOTICE_FORM,
      text: `${summary}\nIts closing message:\nFound the bug.`,
      requestId: "da.subagent-settled:child-1",
      data: {
        senderSessionId: "child-1",
        senderLabel: "agent-1",
        summary,
        stopReason: "completed",
      },
    },
  ]);
});

test("an old unnamed child's settlement draft needs neither a label nor a stop reason", async () => {
  const ports = basePorts();
  const summary =
    "Background subagent child-old finished and will do no further work unless you send it more.";
  const oldDraft: SubagentNoticeDraft = {
    targetSessionId: "parent-1",
    entryKind: SUBAGENT_SETTLED_ENTRY_KIND,
    source: SUBAGENT_SETTLED_SOURCE,
    producer: NOTICE_PRODUCER,
    form: NOTICE_FORM,
    text: `${summary}\nIts closing message:\nOld result.`,
    requestId: "da.subagent-settled:child-old",
    data: { senderSessionId: "child-old", summary },
  };

  await ports.deliverNotice(oldDraft);

  assert.deepEqual(ports.notices[0]?.data, { senderSessionId: "child-old", summary });
  assert.equal(Object.hasOwn(oldDraft.data, "senderLabel"), false);
  assert.equal(Object.hasOwn(oldDraft.data, "stopReason"), false);
  assert.equal(ports.notices[0]?.text, `${summary}\nIts closing message:\nOld result.`);
});

test("caller delivery resolves the result without any parent notice", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec({ delivery: "caller" }));
  finish(ports, 0, { answer: "quiet result", status: "done" });
  assert.deepEqual(await activation.result, { output: "quiet result", stopReason: "completed" });
  assert.equal(ports.notices.length, 0);
});

test("an unanswered run settles a failure notice with the run reason as its diagnostic", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  finish(ports, 0, { answer: "", status: "unanswered", reason: "model_error" });

  assert.deepEqual(await activation.result, {
    output: "",
    stopReason: "error",
    diagnostic: "model_error",
  });
  assert.equal(
    ports.notices[0]?.text,
    "Background subagent agent-1 failed before it finished." +
      "\nIt left no closing message.\nmodel_error",
  );
});

test("a max-tokens run reports upstream's room summary even when it settled done", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  finish(ports, 0, { answer: "", status: "done", reason: "max-tokens" });
  assert.deepEqual(await activation.result, { output: "", stopReason: "max-tokens" });
  assert.equal(
    ports.notices[0]?.text,
    "Background subagent agent-1 ran out of room before it finished.\nIt left no closing message.",
  );
});

test("a rejected startChild resolves an error result instead of rejecting the activation", async () => {
  const ports = basePorts();
  ports.startError = new Error("the submit was rejected");
  const { manager, reported } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  assert.deepEqual(await activation.result, {
    output: "",
    stopReason: "error",
    diagnostic: "the submit was rejected",
  });
  assert.equal(reported.length, 1);
});

test("a failing descendant wait is reported and does not replace the captured result", async () => {
  const ports = basePorts();
  ports.awaitIdleError = new Error("the descendant wait failed");
  const { manager, reported } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  finish(ports, 0, { answer: "still captured", status: "done" });

  assert.deepEqual(await activation.result, { output: "still captured", stopReason: "completed" });
  assert.equal(reported.length, 1);
});

test("a failing notice delivery is reported and never blocks the result", async () => {
  const ports = basePorts();
  ports.deliverError = new Error("the parent session is gone");
  const { manager, reported } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  finish(ports, 0, { answer: "captured", status: "done" });

  assert.deepEqual(await activation.result, { output: "captured", stopReason: "completed" });
  assert.equal(reported.length, 1);
});

test("dispose aborts the live child, awaits its settlement and is idempotent", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  const disposal = activation.dispose();
  assert.equal(activation.dispose(), disposal);
  await disposal;

  assert.equal(ports.aborts.length, 1);
  assert.equal(ports.aborts[0]?.reason, "the subagent activation was disposed");
  assert.deepEqual(await activation.result, { output: "", stopReason: "aborted" });
  // A stop is still a settlement: the parent hears it ended.
  assert.equal(ports.notices.length, 1);
  await activation.dispose();
  assert.equal(ports.aborts.length, 1);
});

test("a failed abort rejects dispose while the activation result still settles", async () => {
  const ports = basePorts();
  ports.abortError = new Error("the abort failed");
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  await assert.rejects(activation.dispose(), /the abort failed/);
  assert.deepEqual(await activation.result, { output: "", stopReason: "aborted" });
});

test("the manager disposes every live child, stops admission and splits no new activation", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const first = await manager.startActivation(spec());
  const second = await manager.startActivation(spec());

  const disposal = manager.dispose();
  assert.equal(manager.dispose(), disposal);
  await disposal;

  assert.equal(ports.aborts.length, 2);
  assert.deepEqual(await first.result, { output: "", stopReason: "aborted" });
  assert.deepEqual(await second.result, { output: "", stopReason: "aborted" });
  await assert.rejects(manager.startActivation(spec()), failure("CHILD_UNAVAILABLE"));
  await assert.rejects(
    manager.listAgentTree({ callerConversationId: "1" }),
    failure("CHILD_UNAVAILABLE"),
  );
});

test("a start whose parent session id cannot be resolved refuses with CHILD_UNAVAILABLE", async () => {
  const ports = basePorts();
  ports.unresolvedConversations.add("1");
  const { manager } = managerFor(ports);
  await assert.rejects(manager.startActivation(spec()), failure("CHILD_UNAVAILABLE"));
  assert.equal(ports.creations.length, 0);
});

test("a start cancelled before admission creates no child", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(manager.startActivation(spec({ signal: controller.signal })));
  assert.equal(ports.creations.length, 0);
});

test("a failed child creation releases its capacity slot", async () => {
  const ports = basePorts();
  ports.maxActiveValue = 1;
  ports.createError = new Error("the host refused the session");
  const { manager } = managerFor(ports);
  await assert.rejects(manager.startActivation(spec()), /the host refused the session/);

  ports.createError = undefined;
  const activation = await manager.startActivation(spec());
  assert.equal(activation.childId, "child-1");
});

test("a fork passes the completed-turn boundary and spawn/empty forks pass no seed", async () => {
  const ports = basePorts();
  ports.seeds.set("parent-1", 7 as EntryId);
  const { manager } = managerFor(ports);

  await manager.startActivation(spec({ provider: "fork" }));
  assert.equal(ports.creations[0]?.seedAt, 7);
  assert.deepEqual(ports.seedCalls, ["parent-1"]);

  // Spawn never reads the boundary.
  await manager.startActivation(spec());
  assert.deepEqual(ports.seedCalls, ["parent-1"]);
  const spawnCreation = ports.creations[1];
  assert.ok(spawnCreation !== undefined);
  assert.equal("seedAt" in spawnCreation, false);

  // A fork before any completed turn starts empty.
  ports.seeds.delete("parent-1");
  await manager.startActivation(spec({ provider: "fork" }));
  const emptyCreation = ports.creations[2];
  assert.ok(emptyCreation !== undefined);
  assert.equal("seedAt" in emptyCreation, false);
});

test("send_message travels between a direct parent and its direct child in either direction", async () => {
  const ports = basePorts();
  ports.publicIds.set("101", "child-1");
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  const { manager } = managerFor(ports);

  assert.deepEqual(
    await manager.sendMessage({
      fromConversationId: "1",
      toAgentId: "child-1",
      message: "hi",
    }),
    { messageId: "submission-1", delivery: "admitted" },
  );
  const down = ports.notices[0];
  assert.ok(down !== undefined);
  assert.equal(down.targetSessionId, "child-1");
  assert.equal(down.entryKind, AGENT_MESSAGE_ENTRY_KIND);
  assert.equal(down.source, AGENT_MESSAGE_SOURCE);
  assert.equal(down.producer, NOTICE_PRODUCER);
  assert.equal(down.form, RELAY_FORM);
  assert.equal(down.text, "Agent parent-1 sent a message: hi");
  assert.deepEqual(down.data, { senderSessionId: "parent-1" });
  assert.match(down.requestId, /^da\.agent-message:parent-1:/);

  assert.deepEqual(
    await manager.sendMessage({
      fromConversationId: "101",
      toAgentId: "parent-1",
      message: "result",
    }),
    { messageId: "submission-2", delivery: "admitted" },
  );
  assert.equal(ports.notices[1]?.targetSessionId, "parent-1");
  assert.equal(ports.notices[1]?.text, "Agent child-1 sent a message: result");
  assert.deepEqual(ports.notices[1]?.data, { senderSessionId: "child-1" });
});

test("send_message refuses anything but exact adjacency", async () => {
  const ports = basePorts();
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  ports.factsById.set(
    "child-2",
    fact({ sessionId: "child-2", parentId: "parent-1", delegationDepth: 1 }),
  );
  ports.factsById.set(
    "grandchild-1",
    fact({ sessionId: "grandchild-1", parentId: "child-1", delegationDepth: 2 }),
  );
  const { manager } = managerFor(ports);

  const cases: readonly { readonly from: string; readonly to: string }[] = [
    { from: "child-1", to: "child-2" }, // siblings
    { from: "parent-1", to: "grandchild-1" }, // grandparent to grandchild
    { from: "grandchild-1", to: "parent-1" }, // grandchild to grandparent
    { from: "parent-1", to: "parent-1" }, // self
  ];
  for (const { from, to } of cases) {
    ports.publicIds.set(from, from);
    await assert.rejects(
      manager.sendMessage({ fromConversationId: from, toAgentId: to, message: "hi" }),
      failure("UNAUTHORIZED"),
    );
  }
  assert.equal(ports.notices.length, 0);

  await assert.rejects(
    manager.sendMessage({ fromConversationId: "1", toAgentId: "missing", message: "hi" }),
    failure("CHILD_UNAVAILABLE"),
  );
  await assert.rejects(
    manager.sendMessage({ fromConversationId: "missing", toAgentId: "parent-1", message: "hi" }),
    failure("UNAUTHORIZED"),
  );
});

test("a refused relay delivery is a MESSAGE_REFUSED failure naming the cause", async () => {
  const ports = basePorts();
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  ports.deliverError = new Error("the input was not admitted");
  const { manager } = managerFor(ports);

  await assert.rejects(
    manager.sendMessage({ fromConversationId: "1", toAgentId: "child-1", message: "hi" }),
    (error: unknown) =>
      error instanceof SubagentError &&
      error.code === "MESSAGE_REFUSED" &&
      error.message.includes("the input was not admitted"),
  );
});

test("interrupt accepts a descendant and refuses every other target", async () => {
  const ports = basePorts();
  ports.rows = [
    {
      id: "child-1",
      name: "child-1",
      path: "child-1",
      label: "research",
      depth: 1,
      status: "running",
      mode: "spawn",
    },
  ];
  const { manager } = managerFor(ports);

  assert.equal(
    await manager.interrupt({ callerConversationId: "1", targetAgentId: "child-1" }),
    "accepted",
  );
  assert.deepEqual(ports.interrupts, ["child-1"]);
  assert.deepEqual(ports.rowCalls, [{ callerSessionId: "parent-1", scope: "descendants" }]);

  await assert.rejects(
    manager.interrupt({ callerConversationId: "1", targetAgentId: "child-9" }),
    failure("INTERRUPT_REFUSED"),
  );
  assert.deepEqual(ports.interrupts, ["child-1"]);
});

test("listAgentTree returns the root row and the whole tree below it", async () => {
  const ports = basePorts();
  const rows: readonly SubagentRow[] = [
    {
      id: "child-1",
      name: "child-1",
      path: "child-1",
      label: "research",
      depth: 1,
      status: "inactive",
      mode: "fork",
    },
  ];
  ports.rows = rows;
  const { manager } = managerFor(ports);

  assert.deepEqual(await manager.listAgentTree({ callerConversationId: "1" }), {
    root: {
      id: "parent-1",
      name: "lead",
      path: "",
      label: "root agent",
      depth: 0,
      status: "running",
      mode: "unknown",
    },
    rows,
  });
  assert.deepEqual(ports.rowCalls, [{ callerSessionId: "parent-1", scope: "descendants" }]);
});

test("a subagent caller still lists from the top-level root", async () => {
  const ports = basePorts();
  ports.publicIds.set("101", "child-1");
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1, running: true }),
  );
  ports.roots.set("child-1", "parent-1");
  ports.rows = [
    row({ id: "child-2", name: "sibling", path: "sibling", parentSessionId: "parent-1" }),
  ];
  const { manager } = managerFor(ports);

  const tree = await manager.listAgentTree({ callerConversationId: "101" });
  assert.equal(tree.root.id, "parent-1");
  assert.equal(tree.root.name, "lead");
  assert.deepEqual(ports.rowCalls, [{ callerSessionId: "parent-1", scope: "descendants" }]);
});

/** One listed child row as the manager's resolution reads it. */
function row(overrides: Partial<SubagentRow> & Pick<SubagentRow, "id">): SubagentRow {
  return {
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    path: overrides.path ?? overrides.name ?? overrides.id,
    label: overrides.label ?? `Child ${overrides.id}`,
    depth: overrides.depth ?? 1,
    status: overrides.status ?? "running",
    mode: overrides.mode ?? "spawn",
    ...(overrides.parentSessionId === undefined
      ? {}
      : { parentSessionId: overrides.parentSessionId }),
  };
}

test("a wait settles on the live child's closing text with its label", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  const waiting = manager.waitFor({
    callerConversationId: "1",
    agentId: "child-1",
    timeoutMs: 1_000,
  });
  finish(ports, 0, { answer: "Found the bug.", status: "done" });

  assert.deepEqual(await waiting, {
    id: "child-1",
    label: "research",
    name: "agent-1",
    status: "settled",
    timedOut: false,
    stopReason: "completed",
    output: "Found the bug.",
  });
  assert.deepEqual(await activation.result, { output: "Found the bug.", stopReason: "completed" });
});

test("a wait after settlement answers from the retained result", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  finish(ports, 0, { answer: "settled earlier", status: "done" });
  await activation.result;

  assert.deepEqual(
    await manager.waitFor({ callerConversationId: "1", agentId: "child-1", timeoutMs: 1_000 }),
    {
      id: "child-1",
      label: "research",
      name: "agent-1",
      status: "settled",
      timedOut: false,
      stopReason: "completed",
      output: "settled earlier",
    },
  );
});

test("a unique label addresses the caller's descendant", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  await manager.startActivation(spec());
  const waiting = manager.waitFor({
    callerConversationId: "1",
    agentId: "research",
    timeoutMs: 1_000,
  });
  finish(ports, 0, { answer: "by label", status: "done" });
  const waited = await waiting;
  assert.equal(waited.id, "child-1");
  assert.equal(waited.label, "research");
  assert.equal(waited.status, "settled");
});

test("an ambiguous label is a CHILD_UNAVAILABLE refusal naming the candidates", async () => {
  const ports = basePorts();
  ports.rows = [
    row({ id: "child-1", label: "research", parentSessionId: "parent-1" }),
    row({ id: "child-2", label: "research", parentSessionId: "parent-1" }),
  ];
  const { manager } = managerFor(ports);
  await manager.startActivation(spec());
  await manager.startActivation(spec());

  await assert.rejects(
    manager.waitFor({ callerConversationId: "1", agentId: "research", timeoutMs: 1_000 }),
    (error: unknown) =>
      error instanceof SubagentError &&
      error.code === "CHILD_UNAVAILABLE" &&
      /ambiguous/.test(error.message) &&
      error.message.includes("child-1, child-2"),
  );
});

test("a wait times out without cancelling the child", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  assert.deepEqual(
    await manager.waitFor({ callerConversationId: "1", agentId: "child-1", timeoutMs: 10 }),
    { id: "child-1", label: "research", name: "agent-1", status: "timedOut", timedOut: true },
  );
  // The timeout is not a stop: no abort was requested and the child's run still settles.
  assert.equal(ports.aborts.length, 0);
  finish(ports, 0, { answer: "never cancelled", status: "done" });
  assert.deepEqual(await activation.result, {
    output: "never cancelled",
    stopReason: "completed",
  });
});

test("an aborted wait rejects with the signal reason and leaves the child running", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());
  const controller = new AbortController();
  const reason = new Error("the reader gave up");

  const waiting = manager.waitFor({
    callerConversationId: "1",
    agentId: "child-1",
    timeoutMs: 60_000,
    signal: controller.signal,
  });
  controller.abort(reason);

  await assert.rejects(waiting, (error: unknown) => error === reason);
  assert.equal(ports.aborts.length, 0);
  finish(ports, 0, { answer: "still mine", status: "done" });
  assert.deepEqual(await activation.result, { output: "still mine", stopReason: "completed" });
});

test("a descendant with no live activation or retained settlement is unavailable", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-9", label: "long gone", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);

  assert.deepEqual(
    await manager.waitFor({ callerConversationId: "1", agentId: "long gone", timeoutMs: 1_000 }),
    { id: "child-9", label: "long gone", name: "child-9", status: "unavailable", timedOut: false },
  );
});

test("an unknown or non-descendant target is refused with CHILD_UNAVAILABLE", async () => {
  const ports = basePorts();
  ports.factsById.set("stranger-1", fact({ sessionId: "stranger-1", running: true }));
  const { manager } = managerFor(ports);

  await assert.rejects(
    manager.waitFor({ callerConversationId: "1", agentId: "stranger-1", timeoutMs: 1_000 }),
    failure("CHILD_UNAVAILABLE"),
  );
  await assert.rejects(
    manager.waitFor({ callerConversationId: "1", agentId: "no-such-agent", timeoutMs: 1_000 }),
    failure("CHILD_UNAVAILABLE"),
  );
});

test("a non-positive wait timeout is refused before any caller lookup", async () => {
  const ports = basePorts();
  const { manager } = managerFor(ports);
  await assert.rejects(
    manager.waitFor({ callerConversationId: "1", agentId: "child-1", timeoutMs: 0 }),
    failure("WAIT_INVALID_TIMEOUT"),
  );
  assert.equal(ports.rowCalls.length, 0);
});

test("an unknown caller conversation is UNAUTHORIZED for a wait", async () => {
  const ports = basePorts();
  ports.unresolvedConversations.add("1");
  const { manager } = managerFor(ports);
  await assert.rejects(
    manager.waitFor({ callerConversationId: "1", agentId: "child-1", timeoutMs: 1_000 }),
    failure("UNAUTHORIZED"),
  );
});

test("interrupt stores its reason and the settlement notice carries it", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  const { manager } = managerFor(ports);
  const activation = await manager.startActivation(spec());

  assert.equal(
    await manager.interrupt({
      callerConversationId: "1",
      targetAgentId: "research",
      reason: "  the slot is needed  ",
    }),
    "accepted",
  );
  assert.deepEqual(ports.interrupts, ["child-1"]);

  finish(ports, 0, { answer: "", status: "unanswered", reason: "aborted", aborted: true });
  assert.deepEqual(await activation.result, {
    output: "",
    stopReason: "aborted",
    interruptReason: "the slot is needed",
  });
  assert.equal(
    ports.notices[0]?.text,
    "Background subagent agent-1 was stopped before it finished." +
      "\nInterrupt reason: the slot is needed\nIt left no closing message.",
  );
  // The same reason is a committed fact, not only prose: a client card reads it from
  // the notice `data`. A completed child's notice keeps no reason (pinned above).
  const data = ports.notices[0]?.data;
  assert.ok(data !== undefined && "summary" in data);
  assert.equal(data.interruptReason, "the slot is needed");
  assert.equal(data.stopReason, "aborted");
});

test("send_message names a sender that recorded a stable name", async () => {
  const ports = basePorts();
  ports.publicIds.set("101", "child-1");
  ports.factsById.set(
    "parent-1",
    fact({ sessionId: "parent-1", delegationDepth: 0, running: true, name: "lead" }),
  );
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  const { manager } = managerFor(ports);

  await manager.sendMessage({ fromConversationId: "1", toAgentId: "child-1", message: "hi" });

  assert.equal(ports.notices[0]?.text, "Agent lead sent a message: hi");
  assert.deepEqual(ports.notices[0]?.data, {
    senderSessionId: "parent-1",
    senderLabel: "lead",
  });
  await manager.dispose();
});

test("send_message omits an empty sender name instead of recording an id label", async () => {
  const ports = basePorts();
  ports.factsById.set("parent-1", fact({ sessionId: "parent-1", name: "" }));
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1 }),
  );
  const { manager } = managerFor(ports);

  await manager.sendMessage({ fromConversationId: "1", toAgentId: "child-1", message: "hi" });

  assert.deepEqual(ports.notices[0]?.data, { senderSessionId: "parent-1" });
  // The existing model-facing fallback is unchanged, including its empty-name behavior.
  assert.equal(ports.notices[0]?.text, "Agent  sent a message: hi");
  await manager.dispose();
});

test("send_message resolves the direct child and the direct parent by unique label", async () => {
  const ports = basePorts();
  ports.rows = [row({ id: "child-1", label: "research", parentSessionId: "parent-1" })];
  ports.factsById.set(
    "child-1",
    fact({ sessionId: "child-1", parentId: "parent-1", delegationDepth: 1, running: true }),
  );
  const { manager } = managerFor(ports);

  await manager.sendMessage({ fromConversationId: "1", toAgentId: "research", message: "hi" });
  assert.equal(ports.notices[0]?.targetSessionId, "child-1");

  ports.publicIds.set("101", "child-1");
  ports.factsById.set(
    "parent-1",
    fact({ sessionId: "parent-1", delegationDepth: 0, title: "orchestrator", running: true }),
  );
  await manager.sendMessage({
    fromConversationId: "101",
    toAgentId: "orchestrator",
    message: "result",
  });
  assert.equal(ports.notices[1]?.targetSessionId, "parent-1");
  assert.equal(ports.notices[1]?.text, "Agent child-1 sent a message: result");
});

test("the retained settlements keep the newest 64 and evict the oldest", async () => {
  const ports = basePorts();
  ports.maxActiveValue = 100;
  const { manager } = managerFor(ports);
  const rows: SubagentRow[] = [];
  for (let index = 1; index <= 65; index += 1) {
    rows.push(row({ id: `child-${index}`, label: `probe ${index}`, parentSessionId: "parent-1" }));
  }
  ports.rows = rows;

  for (let index = 0; index < 65; index += 1) {
    const activation = await manager.startActivation(spec({ label: `probe ${index + 1}` }));
    finish(ports, index, { answer: `answer ${index + 1}`, status: "done" });
    await activation.result;
  }

  const evicted = await manager.waitFor({
    callerConversationId: "1",
    agentId: "child-1",
    timeoutMs: 1_000,
  });
  assert.equal(evicted.status, "unavailable");
  // child-2 is the oldest still retained after the 64-entry window slides once.
  const [oldest, newest] = await Promise.all([
    manager.waitFor({ callerConversationId: "1", agentId: "child-2", timeoutMs: 1_000 }),
    manager.waitFor({ callerConversationId: "1", agentId: "child-65", timeoutMs: 1_000 }),
  ]);
  assert.equal(oldest.status, "settled");
  assert.equal(oldest.output, "answer 2");
  assert.equal(newest.status, "settled");
  assert.equal(newest.output, "answer 65");
});

test("send_message reports admitted, and the settlement reports consumed or missed", async () => {
  const consumed = basePorts();
  const consumedManager = managerFor(consumed).manager;
  const readable = await consumedManager.startActivation(spec());
  consumed.factsById.set("child-1", {
    sessionId: "child-1",
    parentId: "parent-1",
    delegationDepth: 1,
    running: true,
  });
  const sent = await consumedManager.sendMessage({
    fromConversationId: "1",
    toAgentId: "child-1",
    message: "please check the tests",
  });
  assert.deepEqual(sent, {
    messageId: "submission-1",
    delivery: "admitted",
  });
  consumed.steerStates.set(sent.messageId, "consumed");
  finish(consumed, 0, { status: "done", answer: "done" });
  const readResult = await readable.result;
  assert.equal(readResult.steer, "consumed");
  // The notice says nothing about a missed steer.
  assert.equal(
    consumed.notices.some((notice) => notice.text.includes("not read before it finished")),
    false,
  );

  const missed = basePorts();
  const missedManager = managerFor(missed).manager;
  const unread = await missedManager.startActivation(spec());
  missed.factsById.set("child-1", {
    sessionId: "child-1",
    parentId: "parent-1",
    delegationDepth: 1,
    running: true,
  });
  const unreadSent = await missedManager.sendMessage({
    fromConversationId: "1",
    toAgentId: "child-1",
    message: "stop before the deploy",
  });
  // The child finishes before reading; the submission stays queued in the fake.
  finish(missed, 0, { status: "done", answer: "finished early" });
  const unreadResult = await unread.result;
  assert.equal(unreadResult.steer, "missed");
  assert.equal(unreadSent.delivery, "admitted");
  const notice = missed.notices.find((candidate) =>
    candidate.text.includes("A message sent to it was not read before it finished."),
  );
  assert.ok(notice, "the settlement notice names the missed steer");
});

test("a steer-state port failure is contained and reads as missed", async () => {
  const ports = basePorts();
  const manager = managerFor(ports).manager;
  const activation = await manager.startActivation(spec());
  ports.factsById.set("child-1", {
    sessionId: "child-1",
    parentId: "parent-1",
    delegationDepth: 1,
    running: true,
  });
  await manager.sendMessage({
    fromConversationId: "1",
    toAgentId: "child-1",
    message: "a message nothing can prove was read",
  });
  ports.steerError = new Error("the transcript read failed");
  finish(ports, 0, { status: "done", answer: "done" });
  const result = await activation.result;
  assert.equal(result.steer, "missed");
});
