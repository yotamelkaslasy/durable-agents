import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { AssistantMessage, FauxContentBlock, TranscriptContext } from "@earendil-works/pi-ai";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { SessionView } from "@durable-agents/contracts";
import type { Jobs } from "@durable-agents/host-jobs";
import type { SubagentToolPolicy } from "@durable-agents/host-subagent";
import type { ChildToolPolicies } from "@durable-agents/host-tools";
import type { AgentChange, AgentState, ToolRegistration } from "@earendil-works/pi-durable";
import { createSubagentPorts, type SubagentPortsOptions } from "./subagents.js";
import { committedAgentValue } from "./testing/host-suite.js";
import { openTestHost } from "./testing/test-host.js";
import { toolTurn, waitUntil } from "./tools/test-harness.js";

/**
 * The subagent capability end to end: a scripted parent delegates, the child runs in
 * its own durable session, and the parent receives the manager's settlement notice
 * carrying the child's closing message. The fork tool starts the seeded child; the
 * settings cap refuses a depth the host is configured not to allow.
 */

const dirs: string[] = [];

/** One request message's text blocks, joined; strings pass through unchanged. */
function messageText(message: { readonly content: unknown }): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      const { type, text } = block as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? [text] : [];
    })
    .join("");
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function dataDir(): Promise<string> {
  return tempDir("da-subagent-data-");
}

/** A reply that routes the child's marker to its answer and the parent's turns. */
function parentAndChildReply(input: {
  readonly childMarker: string;
  readonly childAnswer: string;
  readonly parentSteps: () => string | readonly FauxContentBlock[] | AssistantMessage;
}): (prompt: string) => string | readonly FauxContentBlock[] | AssistantMessage {
  return (prompt: string) =>
    prompt.includes(input.childMarker) ? input.childAnswer : input.parentSteps();
}

test("a spawn delegation creates a child session and settles it into the parent notice", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-"),
    reply: parentAndChildReply({
      childMarker: "CHILD_TASK_MARKER",
      childAnswer: "the child's closing answer",
      parentSteps: () => {
        parentStep += 1;
        if (parentStep === 1) {
          return toolTurn(
            "subagent",
            { description: "probe the workspace", prompt: "do CHILD_TASK_MARKER please" },
            "sub-1",
          );
        }
        return "parent done";
      },
    }),
  });
  try {
    await host.submit("delegate a probe", "spawn-1");
    // The child is a durable session with the subagent lineage and the label title.
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    const child = (await host.listSessions()).find((summary) => summary.origin === "subagent");
    assert.ok(child !== undefined);
    assert.equal(child.parentId, host.rootSessionId);
    assert.equal(child.title, "probe the workspace");
    assert.equal(child.role, "worker");

    // The parent is woken with the manager's settlement notice: the summary names the
    // child and the body carries the child's closing text.
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("Background subagent")),
      10_000,
    );
    const notice = (await host.snapshot()).entries.find((entry) =>
      entry.text.includes("Background subagent"),
    );
    assert.ok(notice !== undefined);
    // The summary names the child by its stable address name, not its session id.
    assert.match(notice.text, /^Background subagent agent-1 /);
    assert.equal(notice.text.includes(child.id), false);
    assert.match(notice.text, /Its closing message:/);
    assert.match(notice.text, /the child's closing answer/);
    // The presenter keeps the producer's form, which is what the client draws the
    // quiet notice row from instead of a human bubble.
    assert.equal(notice.context?.form, "notice");
    assert.equal(notice.context?.source, "subagent");
    assert.equal(notice.context?.producer, "host");
  } finally {
    await host.close();
  }
});

test("a child that ran out of room settles with upstream's max-tokens summary", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-maxtokens-"),
    reply: (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
      if (prompt.includes("MAX_TOKEN_MARKER")) {
        return fauxAssistantMessage([{ type: "text", text: "partial answer" }], {
          stopReason: "length",
        });
      }
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent",
          { description: "room probe", prompt: "do MAX_TOKEN_MARKER" },
          "max-1",
        );
      }
      return "done";
    },
  });
  try {
    await host.submit("delegate a long probe", "max-1");
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("Background subagent")),
      10_000,
    );
    const notice = (await host.snapshot()).entries.find((entry) =>
      entry.text.includes("Background subagent"),
    );
    assert.ok(notice !== undefined);
    assert.match(notice.text, /ran out of room before it finished/);
    assert.match(notice.text, /partial answer/);
  } finally {
    await host.close();
  }
});

test("a child cwd outside the delegating session's root is refused", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-cwd-"),
    reply: () => {
      parentStep += 1;
      return parentStep === 1
        ? toolTurn(
            "subagent",
            { description: "outside probe", prompt: "never starts", cwd: "/etc" },
            "cwd-1",
          )
        : "parent done";
    },
  });
  try {
    await host.submit("delegate outside the workspace", "cwd-1");
    const failure = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "subagent");
    assert.ok(failure !== undefined);
    assert.match(failure.output ?? "", /outside the delegating session's root/);
    assert.equal(
      (await host.listSessions()).filter((summary) => summary.origin === "subagent").length,
      0,
    );
  } finally {
    await host.close();
  }
});

test("the control tools resolve the calling session and reach a child", async () => {
  let parentStep = 0;
  let childStep = 0;
  let interruptStep = 0;
  let childId: string | undefined;
  const rootId = { id: "" };
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-control-"),
    reply: (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
      if (prompt.includes("CONTROL_CHILD_MARKER")) {
        childStep += 1;
        if (childStep === 1 && rootId.id !== "") {
          return toolTurn(
            "send_message",
            { agent_id: rootId.id, message: "child update" },
            "child-msg",
          );
        }
        return "child done";
      }
      if (prompt.includes("interrupt the child")) {
        // The continuation after the tool result still sees the same user prompt; count
        // the step so the scripted turn ends instead of requesting the interrupt again.
        interruptStep += 1;
        if (interruptStep > 1 || childId === undefined) return "interrupt done";
        return toolTurn("interrupt_agent", { agent_id: childId }, "int-1");
      }
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent",
          { description: "control probe", prompt: "do CONTROL_CHILD_MARKER please" },
          "control-1",
        );
      }
      if (parentStep === 2) return toolTurn("list_agents", {}, "list-1");
      return "parent done";
    },
  });
  try {
    rootId.id = host.rootSessionId;
    await host.submit("delegate a control probe", "control-1");
    // The child's send_message reaches the parent as a relay entry: the child names the
    // public parent id and the manager resolves the child's numeric conversation id.
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("child update")),
      10_000,
    );
    // The parent's list_agents resolves its own caller and lists the whole tree: root `lead`
    // plus the child's path name and description.
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          (entry.tools ?? []).some(
            (tool) => tool.name === "list_agents" && (tool.output ?? "").includes("control probe"),
          ),
        ),
      10_000,
    );
    const list = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "list_agents");
    assert.ok(list !== undefined);
    assert.match(list.output ?? "", /^lead \[/m);
    assert.match(list.output ?? "", /agent-1 \[[a-z]+\] — control probe/);
    const child = (await host.listSessions()).find((summary) => summary.origin === "subagent");
    assert.ok(child !== undefined);
    childId = child.id;
    // The send_message result carries the real submission id, not the request id.
    let childView: SessionView | undefined;
    const stopWatch = await host.watchSession(child.id, (view) => {
      childView = view;
    });
    try {
      await waitUntil(() => {
        const sent = (childView?.entries ?? [])
          .flatMap((entry) => entry.tools ?? [])
          .find((tool) => tool.name === "send_message");
        const details = sent?.details;
        if (typeof details !== "object" || details === null) return false;
        const messageId = (details as { readonly messageId?: unknown }).messageId;
        return typeof messageId === "string" && /^\d+$/.test(messageId);
      }, 10_000);
    } finally {
      stopWatch();
    }
    // The parent's interrupt_agent authorizes the descendant and reports acceptance.
    await host.submit("interrupt the child", "control-2");
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          (entry.tools ?? []).some(
            (tool) =>
              tool.name === "interrupt_agent" &&
              (tool.output ?? "").includes(`interrupt requested for agent ${childId ?? ""}`),
          ),
        ),
      10_000,
    );
  } finally {
    await host.close();
  }
});

test("a parent's wait_agent blocks for a child's settlement and returns its closing message", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-wait-"),
    reply: (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
      if (prompt.includes("WAIT_CHILD_MARKER")) return "the waited child answer";
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent",
          { description: "wait probe", name: "waiter", prompt: "do WAIT_CHILD_MARKER please" },
          "wait-1",
        );
      }
      if (parentStep === 2) {
        // The stable name is written into the child descriptor and resolves to the child.
        return toolTurn("wait_agent", { agent_id: "waiter", timeout_ms: 10_000 }, "wait-2");
      }
      return "parent done";
    },
  });
  try {
    await host.submit("delegate then wait", "wait-1");
    const waitEntry = async () =>
      (await host.snapshot()).entries
        .flatMap((entry) => entry.tools ?? [])
        .find((tool) => tool.name === "wait_agent");
    await waitUntil(async () => {
      const entry = await waitEntry();
      return entry !== undefined && (entry.output ?? "").includes("the waited child answer");
    }, 10_000);
    const entry = await waitEntry();
    assert.ok(entry !== undefined);
    assert.match(entry.output ?? "", /Background subagent .* finished/);
    assert.match(entry.output ?? "", /Its closing message:\nthe waited child answer/);
    const details = entry.details as
      | { readonly status?: unknown; readonly timedOut?: unknown; readonly output?: unknown }
      | undefined;
    assert.equal(details?.status, "settled");
    assert.equal(details?.timedOut, false);
    assert.equal(details?.output, "the waited child answer");
  } finally {
    await host.close();
  }
});

test("interrupt_agent's reason reaches the parent's settlement notice", async () => {
  let parentStep = 0;
  let childStep = 0;
  let interruptStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-interrupt-reason-"),
    reply: (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
      if (prompt.includes("HOLD_CHILD_MARKER")) {
        childStep += 1;
        // Hold the child's run open so the parent's interrupt lands on a live activation.
        return childStep === 1
          ? toolTurn("bash", { command: "sleep 15", description: "hold open" }, "hold-bash")
          : "child done";
      }
      if (prompt.includes("interrupt the held child")) {
        interruptStep += 1;
        if (interruptStep > 1) return "interrupt done";
        return toolTurn(
          "interrupt_agent",
          { agent_id: "hold probe", reason: "the parent needs the slot" },
          "int-1",
        );
      }
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent",
          { description: "hold probe", prompt: "do HOLD_CHILD_MARKER please" },
          "hold-1",
        );
      }
      return "parent done";
    },
  });
  try {
    await host.submit("delegate a held child", "hold-1");
    await waitUntil(
      async () =>
        (await host.listSessions()).some(
          (summary) => summary.origin === "subagent" && summary.runStatus === "running",
        ),
      10_000,
    );
    await host.submit("interrupt the held child", "interrupt-1");
    // Both settle independently: the notice is delivered by the manager's detached
    // settlement, the tool result commits on the parent's turn. Wait for the pair.
    await waitUntil(async () => {
      const entries = (await host.snapshot()).entries;
      return (
        entries.some((entry) => entry.text.includes("was stopped before it finished")) &&
        entries.some((entry) => (entry.tools ?? []).some((tool) => tool.name === "interrupt_agent"))
      );
    }, 10_000);
    const notice = (await host.snapshot()).entries.find((entry) =>
      entry.text.includes("was stopped before it finished"),
    );
    assert.ok(notice !== undefined);
    // The unchanged summary line, then the reason the caller recorded.
    assert.match(notice.text, /Interrupt reason: the parent needs the slot/);
    assert.match(notice.text, /It left no closing message\./);
    const interrupt = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "interrupt_agent");
    assert.ok(interrupt !== undefined);
    assert.equal(interrupt.output, "interrupt requested for agent hold probe");
  } finally {
    await host.close();
  }
});

test("the fork tool starts a second child and the depth setting refuses a zero cap", async () => {
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-fork-"),
    reply: parentAndChildReply({
      childMarker: "FORK_TASK_MARKER",
      childAnswer: "the forked closing answer",
      parentSteps: () => {
        parentStep += 1;
        if (parentStep === 1) return "completed parent turn";
        if (parentStep === 2) {
          return toolTurn(
            "subagent_fork",
            { description: "seeded probe", prompt: "do FORK_TASK_MARKER please" },
            "fork-1",
          );
        }
        return "parent done";
      },
    }),
  });
  try {
    await host.submit("first parent turn", "fork-1");
    await host.submit("delegate a fork", "fork-2");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    const child = (await host.listSessions()).find((summary) => summary.origin === "subagent");
    assert.ok(child !== undefined);
    assert.equal(child.title, "seeded probe");
    // The fork seeded the parent's completed turn: the child transcript carries the
    // parent's user entry and answer, and never the in-flight turn that started the fork.
    let childView: SessionView | undefined;
    const stopWatch = await host.watchSession(child.id, (view) => {
      childView = view;
    });
    try {
      await waitUntil(() => {
        const text = childView?.entries.map((entry) => entry.text).join("\n") ?? "";
        return text.includes("first parent turn") && text.includes("completed parent turn");
      }, 10_000);
      const seeded = childView?.entries.map((entry) => entry.text).join("\n") ?? "";
      assert.match(seeded, /first parent turn/);
      assert.match(seeded, /completed parent turn/);
      assert.doesNotMatch(seeded, /delegate a fork/);
    } finally {
      stopWatch();
    }
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          entry.text.includes("the forked closing answer"),
        ),
      10_000,
    );

    // A configured zero depth refuses every delegation; no child is published.
    await host.updateSettings({ subagent: { maxDepth: 0 } });
    let refusedStep = 0;
    const refused = await openTestHost({
      dataDir: await dataDir(),
      workspace: await tempDir("da-subagent-depth-"),
      reply: () => {
        refusedStep += 1;
        return refusedStep === 1
          ? toolTurn("subagent", { description: "refused probe", prompt: "never starts" }, "sub-2")
          : "done";
      },
    });
    try {
      await refused.updateSettings({ subagent: { maxDepth: 0 } });
      await refused.submit("try to delegate", "depth-1");
      const summaries = await refused.listSessions();
      assert.equal(
        summaries.filter((summary) => summary.origin === "subagent").length,
        0,
        "a zero depth cap publishes no child",
      );
    } finally {
      await refused.close();
    }
  } finally {
    await host.close();
  }
});

/**
 * The child thinking policy end to end: a delegating conversation at High passes its level to
 * the generic spawn and to the fork-seeded child, both of which continue its work and record no
 * level of their own. The committed `pi.agent` is the discriminating evidence; at the harness
 * `off` fallback a request omits `reasoning` whether the level was inherited or cleared.
 */
test("a generic spawn and a fork child record the delegated High level", async () => {
  const dir = await dataDir();
  let spawnStep = 0;
  let forkStep = 0;
  const host = await openTestHost({
    dataDir: dir,
    workspace: await tempDir("da-subagent-thinking-"),
    reasoning: true,
    sessionStorage: { compression: "none" },
    reply: (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
      if (prompt.includes("SPAWN_THINKING_MARKER")) return "the spawn child answer";
      if (prompt.includes("FORK_THINKING_MARKER")) return "the fork child answer";
      if (prompt.includes("delegate a spawn")) {
        spawnStep += 1;
        return spawnStep === 1
          ? toolTurn(
              "subagent",
              { description: "thinking spawn", prompt: "do SPAWN_THINKING_MARKER please" },
              "thinking-spawn-1",
            )
          : "spawn delegation done";
      }
      if (prompt.includes("delegate a fork")) {
        forkStep += 1;
        return forkStep === 1
          ? toolTurn(
              "subagent_fork",
              { description: "thinking fork", prompt: "do FORK_THINKING_MARKER please" },
              "thinking-fork-1",
            )
          : "fork delegation done";
      }
      return prompt.includes("first parent turn") ? "completed parent turn" : "parent done";
    },
  });
  let spawnChildId: string | undefined;
  let forkChildId: string | undefined;
  const rootSessionId = host.rootSessionId;
  try {
    assert.equal(await host.setThinking(rootSessionId, "high"), "high");
    // The completed turn the fork seeds, so both children are created from a High parent.
    await host.submit("first parent turn", "thinking-seed-1");

    await host.submit("delegate a spawn", "thinking-spawn-1");
    await waitUntil(
      async () =>
        (await host.listSessions()).some(
          (summary) => summary.origin === "subagent" && summary.title === "thinking spawn",
        ),
      10_000,
    );
    spawnChildId = (await host.listSessions()).find(
      (summary) => summary.origin === "subagent" && summary.title === "thinking spawn",
    )?.id;
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          entry.text.includes("the spawn child answer"),
        ),
      10_000,
    );

    await host.submit("delegate a fork", "thinking-fork-submit");
    await waitUntil(
      async () =>
        (await host.listSessions()).some(
          (summary) => summary.origin === "subagent" && summary.title === "thinking fork",
        ),
      10_000,
    );
    forkChildId = (await host.listSessions()).find(
      (summary) => summary.origin === "subagent" && summary.title === "thinking fork",
    )?.id;
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          entry.text.includes("the fork child answer"),
        ),
      10_000,
    );
  } finally {
    await host.close();
  }

  assert.ok(spawnChildId !== undefined, "the spawn created a child session");
  assert.ok(forkChildId !== undefined, "the fork created a child session");
  for (const [label, id] of [
    ["the delegating session", rootSessionId],
    ["the generic spawn child", spawnChildId],
    ["the fork child", forkChildId],
  ] as const) {
    const agent = await committedAgentValue(dir, id);
    assert.equal(agent["thinkingLevel"], "high", label);
  }
});

function portsForActivationEnd(options: {
  readonly failJobs?: boolean;
  readonly failTerminals?: boolean;
}) {
  const disposedJobs: string[] = [];
  const disposedOwners: string[] = [];
  const reported: unknown[] = [];
  const ports = createSubagentPorts({
    harness: {
      conversation: async (id: string) => ({ id, waitForIdle: async () => {} }),
    },
    context: BACKGROUND_CONTEXT,
    jobs: {
      disposeSession: async (sessionId: string) => {
        disposedJobs.push(sessionId);
        if (options.failJobs === true) throw new Error("job disposal failed");
      },
    } as unknown as Jobs,
    terminals: {
      disposeOwner: async (owner: string) => {
        disposedOwners.push(owner);
        if (options.failTerminals === true) throw new Error("terminal disposal failed");
      },
    },
    onReport: (error: unknown) => reported.push(error),
  } as unknown as SubagentPortsOptions);
  return { ports, disposedJobs, disposedOwners, reported };
}

const child = { sessionId: "session-child", conversationId: "12" };

/** The composed surface the policy tests intersect: the four read tools plus the rest. */
const POLICY_COMPOSED = [
  "read",
  "list_files",
  "glob_files",
  "grep_files",
  "bash",
  "write",
  "edit",
  "codemode",
  "web_fetch",
  "read_tool_output",
  "subagent",
  "wait_agent",
  "list_agents",
  "send_message",
  "interrupt_agent",
  "subagent_fork",
  "present",
  "todo_write",
];

const POLICY_READ_ONLY = ["read", "list_files", "glob_files", "grep_files"];
const POLICY_ORCHESTRATOR_ADDED = [
  "read_tool_output",
  "write",
  "edit",
  "subagent",
  "wait_agent",
  "list_agents",
  "send_message",
  "interrupt_agent",
];

/** The host's three policy arms over {@link POLICY_COMPOSED}. */
function policyToolPolicies(): ChildToolPolicies {
  const composed = POLICY_COMPOSED.map((name) => ({ name }) as unknown as ToolRegistration);
  const readOnly = composed.filter((tool) => !POLICY_READ_ONLY.includes(tool.name));
  return {
    composed,
    readOnly,
    orchestrator: readOnly.filter((tool) => !POLICY_ORCHESTRATOR_ADDED.includes(tool.name)),
  };
}

/**
 * Create one child through the real ports over a fake harness and report the removal names
 * the host wrote into the child's agent document. A refusal is returned, not thrown.
 */
async function createChildRemovals(input: {
  readonly tools?: AgentState["tools"];
  readonly modelTools?: AgentState["modelTools"];
  readonly toolPolicy?: SubagentToolPolicy;
  readonly childExcludedTools?: readonly string[];
  readonly provider?: "spawn" | "fork";
  readonly depth?: number;
}): Promise<{
  readonly removed: readonly string[];
  readonly change?: AgentChange;
  readonly creations: number;
  readonly forkCreations: number;
  readonly error?: Error;
}> {
  let captured: AgentChange | undefined;
  let creations = 0;
  let forkCreations = 0;
  const capture = (options: { readonly agent?: AgentChange }) => {
    creations += 1;
    captured = options.agent ?? {};
    return { id: 2 };
  };
  const parent = {
    id: 1,
    agent: async () => ({ model: { provider: "mock", modelId: "mock-1" } }),
    fork: async (_at: number, options: { readonly agent?: AgentChange }) => {
      forkCreations += 1;
      return capture(options);
    },
  };
  const fake = {
    harness: {
      conversation: async () => parent,
      snapshot: async (doc: { definition: { kind: string } }) =>
        doc.definition.kind === "pi.agent"
          ? { tools: input.tools, modelTools: input.modelTools }
          : undefined,
      createConversation: async (options: { readonly agent?: AgentChange }) => capture(options),
      commit: async (
        change: (tx: {
          doc: (doc: { definition: { kind: string } }) => Promise<Record<string, unknown>>;
        }) => Promise<unknown>,
      ) => change({ doc: async () => ({}) }),
    },
    context: BACKGROUND_CONTEXT,
    storage: { sessionIdFor: () => "public-child-uuid" },
    catalog: { model: () => ({ contextWindow: 128000 }) },
    sessions: {
      rename: async () => "review",
      delete: async (id: string) => [id],
    },
    hostSettings: () => ({
      general: { defaultPermission: "auto" },
      subagent: { maxDepth: 2, maxActiveSubagents: 8 },
    }),
    presentation: {
      rememberStatus: async () => {},
      rememberUsage: async () => {},
      refreshSessions: () => {},
    },
    childExcludedTools: (input.childExcludedTools ?? []).map(
      (name) => ({ name }) as unknown as ToolRegistration,
    ),
    childToolPolicies: policyToolPolicies(),
    plan: { reconcile: async () => {}, view: async () => ({ enabled: false }) },
    goal: { view: async () => undefined },
  } as unknown as SubagentPortsOptions;
  const ports = createSubagentPorts(fake);
  try {
    await ports.createChild({
      provider: input.provider ?? "spawn",
      ...(input.provider === "fork" ? { seedAt: 9 } : {}),
      parentConversationId: "1",
      parentSessionId: "parent-uuid",
      ownerTaskId: 1,
      label: "review",
      name: "reviewer",
      depth: input.depth ?? 1,
      ...(input.toolPolicy === undefined ? {} : { toolPolicy: input.toolPolicy }),
    } as Parameters<typeof ports.createChild>[0]);
  } catch (error) {
    return {
      removed: [],
      creations,
      forkCreations,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
  assert.ok(captured !== undefined);
  const composition = captured.tools;
  assert.ok(composition != null && "remove" in composition);
  assert.equal(Object.hasOwn(captured, "modelTools"), false);
  return {
    removed: (composition.remove ?? []).map((tool) => tool.name),
    change: captured,
    creations,
    forkCreations,
  };
}

test("the parent's stored offer filter bounds the child's removals in all four forms", async () => {
  const readOnlyRemovals = POLICY_COMPOSED.filter((name) => !POLICY_READ_ONLY.includes(name));
  // Absent: every composed name is allowed, so the read-only arm removes every non-read tool.
  const absent = await createChildRemovals({ toolPolicy: "read-only" });
  assert.deepEqual(absent.removed.slice().sort(), readOnlyRemovals.slice().sort());
  // `{ remove: [] }`: every name is allowed, the same as absent.
  const empty = await createChildRemovals({
    toolPolicy: "read-only",
    modelTools: { remove: [] },
  });
  assert.deepEqual(empty.removed.slice().sort(), readOnlyRemovals.slice().sort());
  // `{ remove: ["bash"] }`: every name except bash, so the read-only arm is unchanged.
  const one = await createChildRemovals({
    toolPolicy: "read-only",
    modelTools: { remove: ["bash"] },
  });
  assert.deepEqual(one.removed.slice().sort(), readOnlyRemovals.slice().sort());
  // An array allowlist: only its names, intersected with the arm.
  const allow = await createChildRemovals({
    toolPolicy: "read-only",
    modelTools: ["read", "list_files"],
  });
  assert.deepEqual(
    allow.removed.slice().sort(),
    POLICY_COMPOSED.filter((name) => name !== "read" && name !== "list_files").sort(),
  );
});

for (const policy of ["read-only", "orchestrator", "inherit"] as const) {
  test(`both parent filter shapes intersect before the ${policy} arm`, async () => {
    const filters: readonly AgentState["tools"][] = [
      undefined,
      ["read", "write", "bash", "stale"],
      ["list_files"],
      { remove: ["glob_files", "edit", "stale"] },
      { remove: [] },
      [],
    ];
    const allowed = (filter: AgentState["tools"]): string[] => {
      if (filter === undefined) return POLICY_COMPOSED;
      if (Array.isArray(filter)) return filter.filter((name) => POLICY_COMPOSED.includes(name));
      return POLICY_COMPOSED.filter((name) => !filter.remove?.includes(name));
    };
    const arm =
      policy === "read-only"
        ? POLICY_READ_ONLY
        : policy === "orchestrator"
          ? [...POLICY_READ_ONLY, ...POLICY_ORCHESTRATOR_ADDED]
          : POLICY_COMPOSED;
    for (const tools of filters) {
      for (const modelTools of filters) {
        const result = await createChildRemovals({
          tools,
          modelTools,
          toolPolicy: policy,
          childExcludedTools: ["bash"],
        });
        const permitted = allowed(tools).filter(
          (name) => allowed(modelTools).includes(name) && arm.includes(name) && name !== "bash",
        );
        if (permitted.length === 0) {
          assert.equal((result.error as { code?: string } | undefined)?.code, "CHILD_UNAVAILABLE");
          assert.equal(result.creations, 0);
        } else {
          assert.equal(result.error, undefined);
          assert.deepEqual(
            result.removed.slice().sort(),
            POLICY_COMPOSED.filter((name) => !permitted.includes(name)).sort(),
          );
          assert.equal(result.creations, 1);
        }
      }
    }
  });
}

test("conflicting filters cannot be widened by direct-offer additions", async () => {
  const result = await createChildRemovals({
    tools: ["read", "write"],
    modelTools: { remove: ["write"], add: ["write", "stale"] },
  });
  assert.equal(result.error, undefined);
  assert.deepEqual(
    result.removed.slice().sort(),
    POLICY_COMPOSED.filter((name) => name !== "read").sort(),
  );
});

test("a delegated fork receives the same current-parent complement, including explicit empty", async () => {
  const filters: readonly AgentState["tools"][] = [undefined, { remove: ["bash"] }];
  for (const tools of filters) {
    const spawned = await createChildRemovals({ tools });
    const forked = await createChildRemovals({ tools, provider: "fork" });
    assert.equal(forked.error, undefined);
    assert.equal(forked.creations, 1);
    assert.equal(forked.forkCreations, 1);
    assert.deepEqual(forked.change, spawned.change);
    assert.deepEqual(forked.removed, tools === undefined ? [] : ["bash"]);
    assert.ok(Object.hasOwn(forked.change ?? {}, "tools"));
  }
});

test("a generic child beneath a read-only parent keeps the parent's removals at depth 2", async () => {
  const readOnlyRemovals = POLICY_COMPOSED.filter((name) => !POLICY_READ_ONLY.includes(name));
  // Feed the first delegation's actual composition restriction into its descendant.
  const parent = await createChildRemovals({ toolPolicy: "read-only" });
  assert.equal(parent.error, undefined);
  const result = await createChildRemovals({ tools: { remove: [...parent.removed] }, depth: 2 });
  assert.deepEqual(result.removed.slice().sort(), readOnlyRemovals.slice().sort());
  for (const name of [
    "bash",
    "write",
    "edit",
    "codemode",
    "subagent",
    "send_message",
    "interrupt_agent",
    "list_agents",
    "wait_agent",
  ]) {
    assert.equal(result.removed.includes(name), true, name);
  }
});

test("an empty child intersection refuses CHILD_UNAVAILABLE before creation", async () => {
  const result = await createChildRemovals({
    toolPolicy: "read-only",
    modelTools: { remove: POLICY_COMPOSED },
  });
  assert.ok(result.error !== undefined, "the empty intersection refused");
  assert.equal((result.error as { code?: string }).code, "CHILD_UNAVAILABLE");
  assert.match(String(result.error), /the read-only child tool policy allows no tool/);
  assert.match(String(result.error), /combined parent filters allow/);
  assert.equal(result.creations, 0);
  assert.equal(result.forkCreations, 0);
  assert.match(String(result.error), /child exclusions remove/);
});

test("standing exclusions can empty a permitted arm before either creation route", async () => {
  for (const provider of ["spawn", "fork"] as const) {
    const result = await createChildRemovals({
      provider,
      toolPolicy: "read-only",
      childExcludedTools: POLICY_READ_ONLY,
    });
    assert.equal((result.error as { code?: string } | undefined)?.code, "CHILD_UNAVAILABLE");
    assert.equal(result.creations, 0);
    assert.equal(result.forkCreations, 0);
  }
});

test("a child's activation end disposes its jobs and its terminals by the same owner key", async () => {
  const { ports, disposedJobs, disposedOwners, reported } = portsForActivationEnd({});
  await ports.awaitIdle(child);
  assert.deepEqual(disposedJobs, ["12"]);
  assert.deepEqual(disposedOwners, ["12"]);
  assert.deepEqual(reported, []);
});

test("failing job or terminal disposal is reported and never fails the settlement", async () => {
  const { ports, disposedJobs, disposedOwners, reported } = portsForActivationEnd({
    failJobs: true,
    failTerminals: true,
  });
  await assert.doesNotReject(() => ports.awaitIdle(child));
  assert.deepEqual(disposedJobs, ["12"]);
  // A failed job disposal does not skip the terminal cleanup.
  assert.deepEqual(disposedOwners, ["12"]);
  assert.equal(reported.length, 2);
  assert.match(String(reported[0]), /job disposal failed/);
  assert.match(String(reported[1]), /terminal disposal failed/);
});

test("a failed policy creation write deletes the unstarted child by public UUID; failed cleanup names its orphan", async () => {
  for (const failCleanup of [false, true]) {
    let discoverable = false;
    let submitted = false;
    let published = false;
    const deleted: string[] = [];
    const parent = {
      id: 1,
      agent: async () => ({ model: { provider: "mock", modelId: "mock-1" } }),
    };
    const created = { id: 2 };
    const fake = {
      harness: {
        conversation: async () => parent,
        snapshot: async (doc: { definition: { kind: string } }) =>
          doc.definition.kind === "pi.agent" ? { cwd: "/workspace" } : undefined,
        createConversation: async () => {
          discoverable = true;
          return created;
        },
        commit: async (
          change: (tx: {
            doc: (doc: { definition: { kind: string } }) => Promise<Record<string, unknown>>;
          }) => Promise<unknown>,
        ) =>
          change({
            doc: async (doc) => {
              if (doc.definition.kind === "da.instruction-policy")
                throw new Error("policy disk full");
              return {};
            },
          }),
      },
      context: BACKGROUND_CONTEXT,
      storage: { sessionIdFor: () => "public-child-uuid" },
      catalog: { model: () => ({ contextWindow: 128000 }) },
      sessions: {
        rename: async () => "review",
        submit: async () => {
          submitted = true;
          throw new Error("must not submit");
        },
        delete: async (id: string) => {
          deleted.push(id);
          if (failCleanup) throw new Error("delete disk full");
          discoverable = false;
          return [id];
        },
      },
      hostSettings: () => ({ general: { defaultPermission: "auto" } }),
      presentation: {
        rememberStatus: async () => {},
        rememberUsage: async () => {},
        refreshSessions: () => {
          published = true;
        },
      },
      childExcludedTools: [],
      childToolPolicies: {
        composed: [{ name: "read" }],
        readOnly: [],
        orchestrator: [],
      },
      onChildCreated: () => {
        published = true;
      },
    } as unknown as SubagentPortsOptions;
    const ports = createSubagentPorts(fake);
    await assert.rejects(
      () =>
        ports.createChild({
          provider: "spawn",
          parentConversationId: "1",
          parentSessionId: "parent-uuid",
          ownerTaskId: 1,
          label: "review",
          name: "reviewer",
          depth: 1,
          omitInstructions: true,
        } as Parameters<typeof ports.createChild>[0]),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "CHILD_UNAVAILABLE");
        assert.match(String(error), /da\.instruction-policy failed: policy disk full/);
        if (failCleanup) {
          assert.match(String(error), /cleanup failed: delete disk full/);
          assert.match(String(error), /orphaned child session id: public-child-uuid/);
        } else {
          assert.doesNotMatch(String(error), /orphaned child session id/);
        }
        return true;
      },
    );
    assert.deepEqual(deleted, ["public-child-uuid"]);
    assert.equal(discoverable, failCleanup);
    assert.equal(submitted, false);
    assert.equal(published, false);
  }
});

test("a child's runtime context names it, its parent and its remaining depth", async () => {
  const captured: { prompt: string; context: TranscriptContext | undefined }[] = [];
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-identity-"),
    reply: (prompt, context) => {
      captured.push({ prompt, context });
      if (prompt.includes("CHILD_IDENTITY_MARKER")) return "child done";
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent",
          {
            description: "probe the workspace",
            name: "helper",
            prompt: "do CHILD_IDENTITY_MARKER please",
          },
          "identity-spawn-1",
        );
      }
      return "parent done";
    },
  });
  try {
    await host.submit("delegate a probe", "identity-spawn-submit");
    // The child is detached, so its first request may land after the parent's submit
    // settles. Wait for the capture instead of assuming the activation completed.
    let childRequest: TranscriptContext | undefined;
    await waitUntil(() => {
      childRequest = captured.find((request) =>
        request.prompt.includes("CHILD_IDENTITY_MARKER"),
      )?.context;
      return childRequest !== undefined;
    });
    assert.ok(childRequest !== undefined);
    const system = childRequest.messages.find((message) => message.role === "system");
    assert.ok(system !== undefined && system.role === "system");
    assert.equal(
      system.sections?.["instructions"],
      undefined,
      "generic children add no stored persona",
    );
    const users = (childRequest.messages ?? [])
      .filter((message) => message.role === "user")
      .map((message) => messageText(message));
    const identityAt = users.findIndex(
      (text) =>
        text.startsWith("Current runtime context.") &&
        text.includes("You are a delegated subagent."),
    );
    assert.ok(identityAt >= 0, "the child's snapshot carries its identity line");
    const identity = users[identityAt] ?? "";
    assert.equal(identity.includes('Your name is "helper"'), true);
    assert.equal(identity.includes('your parent is "lead"'), true);
    assert.equal(identity.includes('The root agent of your collaboration tree is "lead"'), true);
    assert.match(
      identity,
      /If your tool surface includes send_message and list_agents, send_message reaches only your direct parent or a direct child/,
    );
    assert.match(identity, /list_agents names the agents in the tree/);
    // The default settings cap is one level, so this child is already at the limit.
    assert.match(identity, /Delegation depth 1 of 1\./);
    assert.match(identity, /cannot delegate further — carry the work out directly/);
    const taskAt = users.findIndex(
      (text) => text.includes("CHILD_IDENTITY_MARKER") && text.includes("do "),
    );
    assert.ok(taskAt > identityAt);
  } finally {
    await host.close();
  }
});

/** Every string inside one message content tree, for reading a request's transcript. */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(stringsIn);
  return [];
}

/** The artifact id one request's transcript names in a bounded-result marker, if any. */
function artifactIdIn(context: TranscriptContext | undefined): string | undefined {
  for (const message of context?.messages ?? []) {
    for (const text of stringsIn(message.content)) {
      const match = /"artifactId":"([a-f0-9]{16})"/.exec(text);
      if (match?.[1] !== undefined) return match[1];
    }
  }
  return undefined;
}

/** Whether one request's transcript carries a text; a tool result's content is a message too. */
function contextIncludes(context: TranscriptContext | undefined, needle: string): boolean {
  return (context?.messages ?? []).some((message) =>
    stringsIn(message.content).some((text) => text.includes(needle)),
  );
}

test("a fork-seeded child reads and searches an artifact its parent spilled", async () => {
  // The sentinel sits inside the region the boundary omits from the bounded text, so the
  // parent's committed result is not enough: only the spilled artifact still has it.
  const sentinel = "OMITTED_MIDDLE_SENTINEL";
  let parentStep = 0;
  let childStep = 0;
  let childArtifactId: string | undefined;
  const host = await openTestHost({
    dataDir: await dataDir(),
    workspace: await tempDir("da-subagent-artifact-"),
    reply: (prompt, context) => {
      if (prompt.includes("SPILL_ARTIFACT_MARKER")) {
        childStep += 1;
        if (childStep === 1) {
          // The fork seed carries the parent's bounded marker, which names the artifact.
          childArtifactId = artifactIdIn(context);
          if (childArtifactId === undefined) return "the seeded marker names no artifact";
          return toolTurn(
            "read_tool_output",
            { artifactId: childArtifactId, query: sentinel },
            "child-read-1",
          );
        }
        return contextIncludes(context, sentinel)
          ? "the child read its parent's spilled artifact"
          : "the artifact query returned no match";
      }
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "bash",
          {
            description: "spill a large result",
            // A long tail survives the shell tool's own 2,000-line/50 KB retention and is
            // still over the 24 KB artifact boundary; line 1700 is in neither retained edge.
            command: `seq 1 2000 | awk 'NR == 1700 { print "${sentinel}"; next } { printf "%s-%065d\\n", $1, 0 }'`,
          },
          "spill-1",
        );
      }
      if (parentStep === 2) return "completed parent turn";
      if (parentStep === 3) {
        return toolTurn(
          "subagent_fork",
          { description: "artifact probe", prompt: "do SPILL_ARTIFACT_MARKER please" },
          "fork-artifact-1",
        );
      }
      return "parent done";
    },
  });
  try {
    await host.submit("spill a result", "artifact-spill-1");
    await host.submit("fork a probe", "artifact-fork-1");
    // The child's seeded transcript names the parent's artifact...
    await waitUntil(() => childArtifactId !== undefined, 10_000);
    assert.match(childArtifactId ?? "", /^[a-f0-9]{16}$/);
    // ...and its query recovered the omitted middle from the parent's session directory.
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          entry.text.includes("the child read its parent's spilled artifact"),
        ),
      10_000,
    );
  } finally {
    await host.close();
  }
});
