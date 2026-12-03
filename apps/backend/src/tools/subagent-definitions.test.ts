import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  fauxAssistantMessage,
  type AssistantMessage,
  type FauxContentBlock,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import type { SessionView } from "@durable-agents/contracts";
import { conversationId } from "@durable-agents/host-session";
import { openSessionStorage, sessionStorageConfig } from "@durable-agents/host-storage";
import { openTestHost } from "../testing/test-host.js";
import type { MockRequestObservation } from "../testing/mock-models.js";
import { cleanupTempDirs, tempDir, toolTurn, waitUntil } from "./test-harness.js";

/**
 * AD3 and EGM Phase 2 end to end through the real host: a workspace definition is discovered
 * by id, a scripted `subagent(agent: "reviewer")` call uses the definition's opted-in persona
 * channel under the read-only tool policy, and the child's committed log and agent document prove
 * it. The model-admission evidence observes the actual provider requests: a declared model is
 * resolved against the host's catalog, a definition child starts with its own model's fresh
 * thinking default, its instruction budget scales from its own window, an unknown id is refused
 * before any child session exists, a provider failure surfaces in the child result without a
 * parent-model retry, and the committed child model survives closing and reopening the host
 * after the definition file is edited. Nothing here reads a provider key or the network.
 */

after(cleanupTempDirs);

const PERSONA = "PERSONA: You are the reviewer. Read the design, report findings, change nothing.";
const TASK_MARKER = "TASK_MARKER review docs/design.md";
/** A plain task with no `agent` id, for the inherited-behavior scope assertion. */
const GENERIC_TASK_MARKER = "GENERIC_TASK_MARKER";
const AGENT_FILE =
  "---\nid: reviewer\ndescription: Review a design document.\nname: Reviewer\n---\n" +
  PERSONA +
  "\n";

/** The four tools a definition-started child keeps, in the order the surface names them. */
const READ_ONLY_CHILD_TOOLS = ["glob_files", "grep_files", "list_files", "read"];

/** The twelve tools an orchestrator definition child is offered. */
const ORCHESTRATOR_CHILD_TOOLS = [
  "edit",
  "glob_files",
  "grep_files",
  "interrupt_agent",
  "list_agents",
  "list_files",
  "read",
  "read_tool_output",
  "send_message",
  "subagent",
  "wait_agent",
  "write",
];

const SYNTH_PERSONA = "PERSONA: You are the synthesizer. Spawn the lenses and write the brief.";
const LENS_PERSONA = "PERSONA: You are a lens. Report findings.";
const SYNTH_FILE =
  "---\nid: synth\ndescription: Synthesize the brainstorm.\ntool-policy: orchestrator\n---\n" +
  SYNTH_PERSONA +
  "\n";
const LENS_FILE = "---\nid: lens\ndescription: A brainstorm lens.\n---\n" + LENS_PERSONA + "\n";

/**
 * Instruction text over a 200K-token child window's 48,000-byte budget but under the
 * parent 1M-token window's 240,000. The two windows therefore render it differently.
 */
const INSTRUCTION_RULE =
  "R".repeat(100_000) + "\nFINAL BUDGET RULE: this line is the newest rule.\n";

/** One message's text blocks, joined; a string content passes through unchanged. */
function messageText(message: { readonly content: unknown }): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as readonly { readonly type?: string; readonly text?: string }[])
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .join("");
}

/** The text one observed transcript carried, joined for an assertion. */
function transcriptText(context: TranscriptContext): string {
  return context.messages.map((message) => messageText(message)).join("\n");
}

/** The observed provider request whose transcript carries a marker, if any. */
function observationWith(
  observations: readonly MockRequestObservation[],
  marker: string,
): MockRequestObservation | undefined {
  return observations.find((observation) => transcriptText(observation.context).includes(marker));
}

/** The instructions baseline one observed request carried: the framed reminder message. */
function instructionBaseline(observation: MockRequestObservation | undefined): string | undefined {
  return observation?.context.messages
    .map((message) => messageText(message))
    .find((text) => text.startsWith("<system-reminder>"));
}

/** Inspect the effective request, not historical section text retained in its transcript. */
function assertNoCodeMode(context: TranscriptContext): void {
  const prompt = getCurrentSystemPrompt(context.messages);
  assert.equal(prompt.includes("<codemode>"), false, "no active SDK section");
  assert.equal(
    prompt.includes("Use the codemode tool when one step"),
    false,
    "no Code Mode guidance",
  );
}

/** One definition file's bytes with an optional declared model. */
function definitionFile(model: string | undefined): string {
  return (
    "---\nid: reviewer\ndescription: Review a design document.\n" +
    (model === undefined ? "" : "model: " + model + "\n") +
    "---\n" +
    PERSONA +
    "\n"
  );
}

test("subagent(agent) prepends the definition and starts a read-only child", async () => {
  const workspace = await tempDir("da-agent-def-ws-");
  const dataDir = await tempDir("da-agent-def-data-");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(join(workspace, ".agents", "agents", "reviewer", "agent.md"), AGENT_FILE);

  // What the child's own model request offered and what the parent scripted.
  const childRequests: { readonly prompt: string; readonly tools: readonly string[] }[] = [];
  // Every actual provider request, so the inherited model is read from the request itself.
  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const reply = (
    prompt: string,
    context?: TranscriptContext,
  ): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes(TASK_MARKER)) {
      childRequests.push({
        prompt,
        tools:
          context === undefined ? [] : getCurrentTools(context.messages).map((tool) => tool.name),
      });
      return "review complete";
    }
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "Review the design",
          prompt: "Please " + TASK_MARKER,
          agent: "reviewer",
        },
        "review-1",
      );
    }
    return "parent done";
  };

  const host = await openTestHost({
    dataDir,
    workspace,
    // A plaintext journal makes the durable agent document readable on disk.
    sessionStorage: { compression: "none" },
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  let childId: string | undefined;
  try {
    await host.submit("please review the design", "agent-def-submit");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    childId = (await host.listSessions()).find((summary) => summary.origin === "subagent")?.id;
    assert.ok(childId !== undefined, "the spawn created one child session");
    // The child runs detached; wait for its request and the parent's settlement notice so
    // the child's first user entry and agent document are committed before the assertions.
    await waitUntil(() => childRequests.length > 0, 10_000);
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("Background subagent")),
      10_000,
    );

    // Assertion 2: the child's first committed user entry is the definition body, a blank
    // line, then the task the parent passed (the manager's return guidance follows both).
    let childView: SessionView | undefined;
    const stopWatch = await host.watchSession(childId, (view) => {
      childView = view;
    });
    try {
      await waitUntil(
        () => childView?.entries.some((entry) => entry.kind === "pi.user") === true,
        10_000,
      );
    } finally {
      stopWatch();
    }
    const firstUser = childView?.entries.find((entry) => entry.kind === "pi.user");
    assert.ok(firstUser !== undefined, "the child committed a user entry");
    assert.ok(
      firstUser.text.startsWith(PERSONA + "\n\nPlease " + TASK_MARKER),
      "the entry starts with the definition body and the task: " +
        JSON.stringify(firstUser.text.slice(0, 200)),
    );
    assert.ok(firstUser.text.includes("Your parent agent id is"));
    // The child is read-only, so the manager names the channel it actually has and never the
    // removed send_message tool.
    assert.equal(firstUser.text.includes("send_message"), false);
    assert.ok(firstUser.text.includes("as your final message"));

    // Assertion 3: the child's first request offered exactly the four read-only tools.
    assert.deepEqual(childRequests[0]?.tools.slice().sort(), READ_ONLY_CHILD_TOOLS);

    // The no-declaration case is unchanged: the child's actual request inherits the
    // parent's model, and the read-only policy still copies the parent's permission preset.
    const childRequest = observationWith(observations, PERSONA);
    assert.ok(childRequest !== undefined, "the child made a model request");
    assertNoCodeMode(childRequest.context);
    assert.equal(childRequest.model.provider, "mock");
    assert.equal(childRequest.model.id, "mock-1");
    const parentRequest = observationWith(observations, "please review the design");
    assert.ok(parentRequest !== undefined, "the parent made a model request");
    assert.equal(parentRequest.model.id, "mock-1");
    assert.equal(
      (await host.permission(childId)).preset,
      (await host.permission(host.rootSessionId)).preset,
      "the child inherits the parent's permission preset",
    );
  } finally {
    await host.close();
  }

  // Assertion 3 (durable half): the child's committed `pi.agent` document records the
  // removals the policy applied, and the four allowlisted tools are not among them. The
  // host is closed, so the store is reopened read-only for the document read.
  assert.ok(childId !== undefined);
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    BACKGROUND_CONTEXT,
  );
  const removedNames: readonly string[] = await (async () => {
    try {
      const numeric = storage.conversationIdFor(childId);
      assert.ok(numeric !== undefined, "the child session has a durable conversation");
      const record = await storage.findDocument(
        {
          kind: "pi.agent",
          scope: { kind: "conversation", conversationId: conversationId(numeric) },
        },
        "current",
        BACKGROUND_CONTEXT,
      );
      assert.ok(record !== undefined, "the child has a committed pi.agent document");
      const stored = await storage.document(record.id, "current", BACKGROUND_CONTEXT);
      assert.ok(stored !== undefined);
      // A definition child records the host default explicitly; an absent key would resolve
      // through the harness fallback instead of this host's own fact.
      assert.equal(stored.value["thinkingLevel"], "off");
      const tools = stored.value["tools"];
      assert.ok(
        typeof tools === "object" && tools !== null && !Array.isArray(tools),
        "the agent document carries a composition filter",
      );
      const removed = tools["remove"];
      assert.ok(Array.isArray(removed), "the filter is a removal list");
      return removed.filter((name): name is string => typeof name === "string");
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  })();
  for (const name of [
    "bash",
    "write",
    "edit",
    "codemode",
    "subagent",
    "subagent_fork",
    "present",
    "todo_write",
    "web_fetch",
    "terminal_open",
    "job_list",
  ]) {
    assert.equal(removedNames.includes(name), true, name + " is removed");
  }
  for (const name of READ_ONLY_CHILD_TOOLS) {
    assert.equal(removedNames.includes(name), false, name + " is kept");
  }
});

test("an orchestrator definition child is offered the arm and its lens child four tools", async () => {
  const workspace = await tempDir("da-agent-orchestrator-ws-");
  await mkdir(join(workspace, ".agents", "agents", "synth"), { recursive: true });
  await mkdir(join(workspace, ".agents", "agents", "lens"), { recursive: true });
  await writeFile(join(workspace, ".agents", "agents", "synth", "agent.md"), SYNTH_FILE);
  await writeFile(join(workspace, ".agents", "agents", "lens", "agent.md"), LENS_FILE);

  const synthRequests: { readonly prompt: string; readonly tools: readonly string[] }[] = [];
  const lensRequests: { readonly prompt: string; readonly tools: readonly string[] }[] = [];
  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  let synthStep = 0;
  const reply = (
    prompt: string,
    context?: TranscriptContext,
  ): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes("LENS_MARKER")) {
      lensRequests.push({
        prompt,
        tools:
          context === undefined ? [] : getCurrentTools(context.messages).map((tool) => tool.name),
      });
      return "lens findings";
    }
    if (prompt.includes("SYNTH_MARKER")) {
      synthRequests.push({
        prompt,
        tools:
          context === undefined ? [] : getCurrentTools(context.messages).map((tool) => tool.name),
      });
      synthStep += 1;
      if (synthStep === 1) {
        return toolTurn(
          "subagent",
          { description: "brainstorm: lens", prompt: "do LENS_MARKER", agent: "lens" },
          "synth-lens-1",
        );
      }
      return "Status: done\nPath: /ws/concepts_brief.md\nSummary: synthesized\nObjections: none\nNot run: none";
    }
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "brainstorm: synth",
          prompt: "Mode: BRAINSTORM\nSYNTH_MARKER",
          agent: "synth",
        },
        "parent-synth-1",
      );
    }
    return "parent done";
  };

  const host = await openTestHost({
    dataDir: await tempDir("da-agent-orchestrator-data-"),
    workspace,
    // The environment settings do not take `subagent`; the fixture seeds the depth.
    subagent: { maxDepth: 2 },
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  try {
    await host.submit("run the brainstorm", "orchestrator-submit");
    await waitUntil(() => synthRequests.length > 0, 10_000);
    await waitUntil(() => lensRequests.length > 0, 10_000);
    // The synthesizer child is offered exactly the twelve arm names, not only the absent set.
    assert.deepEqual(synthRequests[0]?.tools.slice().sort(), ORCHESTRATOR_CHILD_TOOLS);
    // The lens it dispatches is a plain definition child: the four read tools.
    assert.deepEqual(lensRequests[0]?.tools.slice().sort(), READ_ONLY_CHILD_TOOLS);
    for (const marker of ["SYNTH_MARKER", "LENS_MARKER"]) {
      const request = observationWith(observations, marker);
      assert.ok(request !== undefined, `${marker} made a model request`);
      assertNoCodeMode(request.context);
    }
    // The orchestrator guidance names the progress channel and the labeled reply contract.
    assert.ok(synthRequests[0]?.prompt.includes("You have `send_message`"));
    assert.ok(synthRequests[0]?.prompt.includes("`Status:`"));
    assert.ok(synthRequests[0]?.prompt.includes("`Path:`"));
    assert.equal(synthRequests[0]?.prompt.includes("no messaging tools"), false);
  } finally {
    await host.close();
  }
});

test("an opted-in persona is stored, leaves the first task unprefixed, and survives reopen", async () => {
  const workspace = await tempDir("da-agent-stored-ws-");
  const dataDir = await tempDir("da-agent-stored-data-");
  const definitionPath = join(workspace, ".agents", "agents", "reviewer", "agent.md");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(
    definitionPath,
    AGENT_FILE.replace(
      "---\n" + PERSONA,
      "agent-instructions: true\nomit-instructions: true\n---\n" + PERSONA,
    ),
  );
  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const first = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    onRequest: (observation) => observations.push(observation),
    reply: (prompt) => {
      if (prompt.includes(TASK_MARKER)) return "review complete";
      parentStep += 1;
      return parentStep === 1
        ? toolTurn(
            "subagent",
            { description: "Stored review", prompt: "Please " + TASK_MARKER, agent: "reviewer" },
            "stored-1",
          )
        : "parent done";
    },
  });
  let childId: string | undefined;
  try {
    await first.submit("delegate to stored reviewer", "stored-submit");
    await waitUntil(
      async () => (await first.listSessions()).some((row) => row.origin === "subagent"),
      10_000,
    );
    childId = (await first.listSessions()).find((row) => row.origin === "subagent")?.id;
    assert.ok(childId !== undefined);
    await waitUntil(() => observationWith(observations, TASK_MARKER) !== undefined, 10_000);
    await waitUntil(
      async () =>
        (await first.snapshot()).entries.some((entry) =>
          entry.text.includes("Background subagent"),
        ),
      10_000,
    );
    const request = observationWith(observations, TASK_MARKER);
    assert.ok(request !== undefined);
    const system = request.context.messages.find((message) => message.role === "system");
    assert.ok(system !== undefined && system.role === "system");
    assert.equal(system.sections?.["instructions"], `<instructions>\n${PERSONA}\n</instructions>`);
    let childView: SessionView | undefined;
    const unwatch = await first.watchSession(childId, (view) => {
      childView = view;
    });
    try {
      await waitUntil(
        () => childView?.entries.some((entry) => entry.kind === "pi.user") === true,
        10_000,
      );
      const task = childView?.entries.find((entry) => entry.kind === "pi.user")?.text;
      assert.ok(task !== undefined);
      assert.ok(task.startsWith("Please " + TASK_MARKER + "\n\nYour parent agent id is"));
      assert.equal(task.includes(PERSONA), false);
      assert.match(task, /as your final message/);
    } finally {
      unwatch();
    }
  } finally {
    await first.close();
  }
  assert.ok(childId !== undefined);
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    BACKGROUND_CONTEXT,
  );
  try {
    const numeric = storage.conversationIdFor(childId);
    assert.ok(numeric !== undefined);
    const record = await storage.findDocument(
      {
        kind: "pi.agent",
        scope: { kind: "conversation", conversationId: conversationId(numeric) },
      },
      "current",
      BACKGROUND_CONTEXT,
    );
    assert.ok(record !== undefined);
    const stored = await storage.document(record.id, "current", BACKGROUND_CONTEXT);
    assert.equal(stored?.value["instructions"], PERSONA);
  } finally {
    await storage.close(BACKGROUND_CONTEXT);
  }
  await writeFile(definitionPath, AGENT_FILE.replace(PERSONA, "CHANGED PERSONA"));
  const reopenedObservations: MockRequestObservation[] = [];
  const reopened = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    onRequest: (observation) => reopenedObservations.push(observation),
    reply: () => "continued review",
  });
  try {
    await reopened.submitSession(childId, "second reviewer task", "reopened-review");
    const request = observationWith(reopenedObservations, "second reviewer task");
    assert.ok(request !== undefined);
    const system = request.context.messages.find((message) => message.role === "system");
    assert.ok(system !== undefined && system.role === "system");
    assert.equal(system.sections?.["instructions"], `<instructions>\n${PERSONA}\n</instructions>`);
    assert.equal(JSON.stringify(request.context).includes("CHANGED PERSONA"), false);
  } finally {
    await reopened.close();
  }
});

test("a malformed opt-in flag refuses dispatch without creating a child", async () => {
  const workspace = await tempDir("da-agent-def-invalid-ws-");
  const definitionPath = join(workspace, ".agents", "agents", "reviewer", "agent.md");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(
    definitionPath,
    AGENT_FILE.replace("---\n" + PERSONA, 'agent-instructions: "true"\n---\n' + PERSONA),
  );
  let step = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-agent-def-invalid-data-"),
    workspace,
    reply: () =>
      ++step === 1
        ? toolTurn(
            "subagent",
            { description: "Invalid review", prompt: "never starts", agent: "reviewer" },
            "invalid-1",
          )
        : "parent done",
  });
  try {
    await host.submit("delegate to malformed definition", "invalid-submit");
    const failure = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "subagent");
    assert.ok(failure !== undefined);
    assert.match(failure.output ?? "", /^AGENT_INVALID_DEFINITION:/);
    assert.ok(failure.output?.includes(definitionPath));
    assert.match(failure.output ?? "", /agent-instructions/);
    assert.equal((await host.listSessions()).filter((row) => row.origin === "subagent").length, 0);
  } finally {
    await host.close();
  }
});

test("an unknown agent id fails the tool call before any child session exists", async () => {
  const workspace = await tempDir("da-agent-def-missing-ws-");
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-agent-def-missing-data-"),
    workspace,
    reply: () => {
      parentStep += 1;
      return parentStep === 1
        ? toolTurn(
            "subagent",
            { description: "Missing definition", prompt: "never starts", agent: "absent" },
            "missing-1",
          )
        : "parent done";
    },
  });
  try {
    await host.submit("delegate to a missing definition", "agent-def-missing");
    const failure = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "subagent");
    assert.ok(failure !== undefined);
    assert.match(failure.output ?? "", /^AGENT_UNKNOWN: agent definition "absent" is unknown/);
    assert.equal(
      (await host.listSessions()).filter((summary) => summary.origin === "subagent").length,
      0,
    );
  } finally {
    await host.close();
  }
});

/**
 * A definition's declared model is resolved against the host's catalog at admission: the
 * child's actual provider request carries the declared id and its own defaults, while the
 * parent's request keeps the non-default configuration set on the parent session. The
 * observer reads the real request, not a document.
 */
test("a definition's declared model selects the child model with fresh thinking defaults", async () => {
  const workspace = await tempDir("da-agent-model-ws-");
  const dataDir = await tempDir("da-agent-model-data-");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(
    join(workspace, ".agents", "agents", "reviewer", "agent.md"),
    definitionFile("mock-2"),
  );

  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const reply = (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes(TASK_MARKER)) return "review complete";
    if (prompt.includes(GENERIC_TASK_MARKER)) return "generic complete";
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "Review the design",
          prompt: "Please " + TASK_MARKER,
          agent: "reviewer",
        },
        "review-model-1",
      );
    }
    if (parentStep === 3) {
      // The same parent delegates once more without a definition. A generic child keeps
      // the delegating session's thinking level; only a definition child records `off`.
      return toolTurn(
        "subagent",
        { description: "Generic probe", prompt: "do " + GENERIC_TASK_MARKER + " please" },
        "generic-model-1",
      );
    }
    return "parent done";
  };

  const host = await openTestHost({
    dataDir,
    workspace,
    // The parent model supports thinking and a 1M window; the child model declares a
    // different window and no thinking support beyond `off`, so the two models differ in
    // their supported thinking and their request-time generation facts.
    reasoning: true,
    contextWindow: 1_000_000,
    extraModels: [{ id: "mock-2", name: "Mock 2", contextWindow: 200_000 }],
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  let childId: string | undefined;
  try {
    // A non-default parent thinking level: a fork would carry it; a fresh spawn must not.
    assert.equal(await host.setThinking(host.rootSessionId, "medium"), "medium");
    await host.submit("please review the design", "agent-def-model-submit");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    childId = (await host.listSessions()).find((summary) => summary.origin === "subagent")?.id;
    assert.ok(childId !== undefined, "the spawn created one child session");
    await waitUntil(() => observationWith(observations, PERSONA) !== undefined, 10_000);
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("Background subagent")),
      10_000,
    );

    // The child's actual request ran on the declared model, in the inherited provider,
    // with that model's own window and its fresh thinking default (off) - never the
    // parent's `medium` override.
    const child = observationWith(observations, PERSONA);
    assert.ok(child !== undefined, "the child made a model request");
    assert.equal(child.model.provider, "mock");
    assert.equal(child.model.id, "mock-2");
    assert.equal(child.model.contextWindow, 200_000);
    assert.equal(child.model.reasoning, false);
    assert.equal(
      child.options?.reasoning,
      undefined,
      "the child did not inherit the parent thinking level",
    );
    // The read-only policy is unchanged on the selected-model path: exactly the four tools.
    assert.deepEqual(
      getCurrentTools(child.context.messages)
        .map((tool) => tool.name)
        .sort(),
      READ_ONLY_CHILD_TOOLS,
    );
    // Model selection does not touch the permission preset: the child keeps the parent's.
    assert.equal(
      (await host.permission(childId)).preset,
      (await host.permission(host.rootSessionId)).preset,
      "the child inherits the parent's permission preset",
    );

    // The parent's own request carried the non-default override and the parent model, so
    // the child's absent reasoning is a fresh default rather than an unset parent.
    const parent = observationWith(observations, "please review the design");
    assert.ok(parent !== undefined, "the parent made a model request");
    assert.equal(parent.model.id, "mock-1");
    assert.equal(parent.model.contextWindow, 1_000_000);
    assert.equal(parent.model.reasoning, true);
    assert.equal(parent.options?.reasoning, "medium");

    // The rule is keyed by the creation kind: a definition child records the host default
    // `off`, while a generic spawn keeps the parent's thinking level (the copied `pi.agent`)
    // because it continues the delegating session's work.
    await host.submit("delegate a generic probe", "agent-def-model-generic");
    await waitUntil(
      async () =>
        (await host.listSessions()).filter((summary) => summary.origin === "subagent").length === 2,
      10_000,
    );
    await waitUntil(() => observationWith(observations, GENERIC_TASK_MARKER) !== undefined, 10_000);
    const generic = observationWith(observations, GENERIC_TASK_MARKER);
    assert.ok(generic !== undefined, "the generic spawn made a model request");
    assert.equal(generic.model.id, "mock-1");
    assert.equal(generic.options?.reasoning, "medium");
  } finally {
    await host.close();
  }
});

/**
 * The instruction budget is the selected model's own window scaled and clamped: the child's
 * 200K window allows 48,000 bytes while the parent's 1M window allows 240,000. The same
 * oversized workspace file therefore renders whole for the parent and truncated for the
 * child, and the child's compose leaves the parent's committed baseline intact.
 */
test("a definition child's instruction budget follows its own model window", async () => {
  const workspace = await tempDir("da-agent-budget-ws-");
  const dataDir = await tempDir("da-agent-budget-data-");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(join(workspace, "AGENTS.md"), INSTRUCTION_RULE);
  await writeFile(
    join(workspace, ".agents", "agents", "reviewer", "agent.md"),
    definitionFile("mock-2"),
  );

  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const reply = (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes(TASK_MARKER)) return "review complete";
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "Review the design",
          prompt: "Please " + TASK_MARKER,
          agent: "reviewer",
        },
        "budget-model-1",
      );
    }
    return "parent done";
  };

  const host = await openTestHost({
    dataDir,
    workspace,
    contextWindow: 1_000_000,
    extraModels: [{ id: "mock-2", name: "Mock 2", contextWindow: 200_000 }],
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  try {
    await host.submit("please review the design", "agent-def-budget-submit");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    await waitUntil(() => observationWith(observations, PERSONA) !== undefined, 10_000);
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) => entry.text.includes("Background subagent")),
      10_000,
    );

    const child = observationWith(observations, PERSONA);
    assert.ok(child !== undefined, "the child made a model request");
    assert.equal(child.model.id, "mock-2");
    const childBaseline = instructionBaseline(child);
    assert.ok(childBaseline !== undefined, "the child request carried an instructions baseline");
    const childBytes = Buffer.byteLength(childBaseline, "utf8");
    assert.ok(
      childBytes <= 48_000,
      "the child baseline is bounded by its 200K window's 48,000-byte budget: " + childBytes,
    );
    assert.equal(
      childBaseline.includes("…[truncated "),
      true,
      "the child's budget truncated the file",
    );
    assert.equal(childBaseline.includes(INSTRUCTION_RULE), false);
    // The renderer keeps the tail share, so the newest rule still reaches the child.
    assert.equal(childBaseline.includes("FINAL BUDGET RULE: this line is the newest rule."), true);

    const parent = observationWith(observations, "please review the design");
    assert.ok(parent !== undefined, "the parent made a model request");
    assert.equal(parent.model.id, "mock-1");
    const parentBaseline = instructionBaseline(parent);
    assert.ok(parentBaseline !== undefined, "the parent request carried an instructions baseline");
    assert.ok(Buffer.byteLength(parentBaseline, "utf8") <= 240_000);
    assert.equal(
      parentBaseline.includes(INSTRUCTION_RULE),
      true,
      "the parent's 1M window carries the whole file",
    );
    assert.equal(parentBaseline.includes("…[truncated "), false);

    // The child's smaller budget did not mutate the parent's committed baseline.
    const committed = (await host.snapshot()).entries.find(
      (entry) =>
        entry.kind === "da.context" &&
        entry.context?.source === "agent-instructions" &&
        entry.context.baseline === true,
    );
    assert.ok(committed !== undefined, "the parent committed its instructions baseline");
    assert.equal(committed.text.includes(INSTRUCTION_RULE), true);
    assert.equal(committed.text.includes("…[truncated "), false);
  } finally {
    await host.close();
  }
});

/**
 * A declared model absent from the catalog refuses admission before any child session
 * exists: the tool call fails with the typed CHILD_UNAVAILABLE refusal naming the
 * definition, the model and the provider - never the caller's child address.
 */
test("a definition's unknown declared model refuses admission before any child exists", async () => {
  const workspace = await tempDir("da-agent-model-missing-ws-");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(
    join(workspace, ".agents", "agents", "reviewer", "agent.md"),
    definitionFile("absent-model"),
  );

  let parentStep = 0;
  const host = await openTestHost({
    dataDir: await tempDir("da-agent-model-missing-data-"),
    workspace,
    reply: () => {
      parentStep += 1;
      return parentStep === 1
        ? toolTurn(
            "subagent",
            {
              description: "Missing model",
              prompt: "never starts",
              agent: "reviewer",
              // The caller's own child address differs from the definition id; the refusal
              // must name the definition, which is the one fact that locates the fault.
              name: "agent-7",
            },
            "missing-model-1",
          )
        : "parent done";
    },
  });
  try {
    await host.submit("delegate to a definition with an unknown model", "agent-def-model-missing");
    const failure = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .find((tool) => tool.name === "subagent");
    assert.ok(failure !== undefined);
    assert.match(
      failure.output ?? "",
      /^CHILD_UNAVAILABLE: agent definition "reviewer" declares model "absent-model"/,
    );
    assert.match(failure.output ?? "", /not in the catalog of provider "mock"/);
    assert.equal(
      failure.output?.includes("agent-7"),
      false,
      "the refusal names the definition, not the child address",
    );
    assert.equal(
      (await host.listSessions()).filter((summary) => summary.origin === "subagent").length,
      0,
    );
  } finally {
    await host.close();
  }
});

/**
 * A catalog-known child model that cannot run the workload surfaces the provider failure:
 * the child session records the model error, the parent receives the failure notice, and
 * the request is made once on the declared model - never retried on the parent model.
 */
test("a catalog-known child model's request failure is exposed without a parent-model retry", async () => {
  const CHILD_FAILURE = "the scripted child provider failed deterministically";
  const workspace = await tempDir("da-agent-failure-ws-");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(
    join(workspace, ".agents", "agents", "reviewer", "agent.md"),
    definitionFile("mock-2"),
  );

  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const reply = (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes(TASK_MARKER)) {
      // The provider's own error message reaches the committed run failure verbatim.
      return fauxAssistantMessage([], { stopReason: "error", errorMessage: CHILD_FAILURE });
    }
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "Review the design",
          prompt: "Please " + TASK_MARKER,
          agent: "reviewer",
        },
        "failure-model-1",
      );
    }
    return "parent done";
  };

  const host = await openTestHost({
    dataDir: await tempDir("da-agent-failure-data-"),
    workspace,
    extraModels: [{ id: "mock-2", name: "Mock 2", contextWindow: 200_000 }],
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  try {
    await host.submit("please review the design", "agent-def-failure-submit");
    await waitUntil(
      async () => (await host.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    const childId = (await host.listSessions()).find(
      (summary) => summary.origin === "subagent",
    )?.id;
    assert.ok(childId !== undefined, "the spawn created one child session");

    // The child session records the provider's failure as its own unanswered run.
    let childView: SessionView | undefined;
    const stopWatch = await host.watchSession(childId, (view) => {
      childView = view;
    });
    try {
      await waitUntil(() => childView?.runFailure !== undefined, 10_000);
    } finally {
      stopWatch();
    }
    assert.equal(childView?.runFailure?.reason, "model_error");
    assert.match(childView?.runFailure?.detail ?? "", new RegExp(CHILD_FAILURE));

    // The parent receives the settlement notice naming the failure, not a completed child.
    await waitUntil(
      async () =>
        (await host.snapshot()).entries.some((entry) =>
          entry.text.includes("failed before it finished"),
        ),
      10_000,
    );
    const notice = (await host.snapshot()).entries.find((entry) =>
      entry.text.includes("failed before it finished"),
    );
    assert.ok(notice !== undefined);
    assert.match(notice.text, /^Background subagent agent-1 failed before it finished/);
    assert.match(notice.text, /model_error/);
    assert.equal(notice.text.includes("finished and will do no further work"), false);

    // One request on the declared model and none on the parent model: no fallback retry.
    const childRequests = observations.filter((observation) =>
      transcriptText(observation.context).includes(PERSONA),
    );
    assert.equal(childRequests.length, 1, "the failed child request was not retried");
    assert.equal(childRequests[0]?.model.provider, "mock");
    assert.equal(childRequests[0]?.model.id, "mock-2");
    const parentRequests = observations.filter((observation) =>
      transcriptText(observation.context).includes("please review the design"),
    );
    assert.ok(parentRequests.length > 0, "the parent kept running on its own model");
    assert.equal(
      parentRequests.every((observation) => observation.model.id === "mock-1"),
      true,
    );
  } finally {
    await host.close();
  }
});

/**
 * The effective child model is durable: after the child settles the host is closed, the
 * source definition is edited to select a different catalog model, and the actual host is
 * reopened over the same data directory and catalog. Host reconstruction recovers the
 * original selection from the child's committed agent, not from the edited definition.
 */
test("a child's selected model survives a host reopen after its definition is edited", async () => {
  const workspace = await tempDir("da-agent-reopen-ws-");
  const dataDir = await tempDir("da-agent-reopen-data-");
  const definitionPath = join(workspace, ".agents", "agents", "reviewer", "agent.md");
  await mkdir(join(workspace, ".agents", "agents", "reviewer"), { recursive: true });
  await writeFile(definitionPath, definitionFile("mock-2"));

  const observations: MockRequestObservation[] = [];
  let parentStep = 0;
  const reply = (prompt: string): string | readonly FauxContentBlock[] | AssistantMessage => {
    if (prompt.includes(TASK_MARKER)) return "review complete";
    parentStep += 1;
    if (parentStep === 1) {
      return toolTurn(
        "subagent",
        {
          description: "Review the design",
          prompt: "Please " + TASK_MARKER,
          agent: "reviewer",
        },
        "reopen-model-1",
      );
    }
    return "parent done";
  };

  const first = await openTestHost({
    dataDir,
    workspace,
    // A plaintext journal makes the child's durable agent document readable on disk.
    sessionStorage: { compression: "none" },
    extraModels: [{ id: "mock-2", name: "Mock 2", contextWindow: 200_000 }],
    onRequest: (observation) => observations.push(observation),
    reply,
  });
  let childId: string | undefined;
  try {
    await first.submit("please review the design", "agent-def-reopen-submit");
    await waitUntil(
      async () => (await first.listSessions()).some((summary) => summary.origin === "subagent"),
      10_000,
    );
    childId = (await first.listSessions()).find((summary) => summary.origin === "subagent")?.id;
    assert.ok(childId !== undefined, "the spawn created one child session");
    await waitUntil(() => observationWith(observations, PERSONA) !== undefined, 10_000);
    // The notice is delivered after the child's run, descendant wait and teardown.
    await waitUntil(
      async () =>
        (await first.snapshot()).entries.some((entry) =>
          entry.text.includes("Background subagent"),
        ),
      10_000,
    );
    assert.equal((await first.sessionModel(childId))?.modelId, "mock-2");
  } finally {
    await first.close();
  }
  assert.ok(childId !== undefined);

  // Supplementary durable evidence: the committed pi.agent document carries the selection.
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    BACKGROUND_CONTEXT,
  );
  try {
    const numeric = storage.conversationIdFor(childId);
    assert.ok(numeric !== undefined, "the child session has a durable conversation");
    const record = await storage.findDocument(
      {
        kind: "pi.agent",
        scope: { kind: "conversation", conversationId: conversationId(numeric) },
      },
      "current",
      BACKGROUND_CONTEXT,
    );
    assert.ok(record !== undefined, "the child has a committed pi.agent document");
    const stored = await storage.document(record.id, "current", BACKGROUND_CONTEXT);
    assert.ok(stored !== undefined);
    const model = stored.value["model"];
    assert.ok(
      typeof model === "object" && model !== null && !Array.isArray(model),
      "the agent document carries its model",
    );
    assert.equal(model["modelId"], "mock-2");
    assert.equal(model["provider"], "mock");
  } finally {
    await storage.close(BACKGROUND_CONTEXT);
  }

  // Edit the source definition to select the other catalog model, then reopen the host.
  await writeFile(definitionPath, definitionFile("mock-1"));
  const reopened = await openTestHost({
    dataDir,
    workspace,
    sessionStorage: { compression: "none" },
    extraModels: [{ id: "mock-2", name: "Mock 2", contextWindow: 200_000 }],
  });
  try {
    // The edited definition now selects mock-1, but the child's stored agent still says
    // mock-2: reconstruction reads the durable session, never the current definition file.
    assert.deepEqual(await reopened.sessionModel(childId), {
      provider: "mock",
      modelId: "mock-2",
    });
  } finally {
    await reopened.close();
  }
});
