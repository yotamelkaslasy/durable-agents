import assert from "node:assert/strict";
import { test } from "node:test";

import type { SessionView } from "@durable-agents/contracts";
import type { TitleGenerationRequest } from "@durable-agents/host-session";

import {
  committedTitleDocuments,
  committedTitleRequests,
  firstView,
  tempDir,
  waitUntil,
} from "./testing/host-suite.js";
import { MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./testing/mock-models.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";
import { toolTurn } from "./tools/test-harness.js";

/** The committed user entry a view carries, as the title's citation vocabulary. */
function userEntryId(view: SessionView): string {
  const entry = view.entries.find((candidate) => candidate.kind === "pi.user");
  if (entry === undefined) throw new Error("the view carries no committed user entry");
  return entry.id;
}

test("provider titles stay off by default: no generator call and the deterministic title", async () => {
  const dir = await tempDir();
  const calls: TitleGenerationRequest[] = [];
  const host = await openTestHost({
    dataDir: dir,
    titleGenerator: {
      async generate(request) {
        calls.push(request);
        return "Provider title";
      },
    },
  });
  try {
    assert.equal((await host.readSettings()).settings.general.providerTitles, false);
    const result = await host.submit("deterministic first prompt", "title-off-1");
    assert.equal(result.status, "done");
    assert.equal((await host.snapshot()).title, "deterministic first prompt");
    assert.equal(calls.length, 0);
    // The toggle off writes one v1-shaped fallback title and no auxiliary record.
    const titles = await committedTitleDocuments(dir);
    assert.equal(
      titles.some((title) => title["source"] === "provider"),
      false,
    );
    assert.deepEqual(await committedTitleRequests(dir), []);
  } finally {
    await host.close();
  }
});

test("the toggle records one auxiliary request and lands a provider title", async () => {
  const dir = await tempDir();
  const calls: TitleGenerationRequest[] = [];
  const host = await openTestHost({
    dataDir: dir,
    titleGenerator: {
      async generate(request) {
        calls.push(request);
        // A terminal colour code proves the stored title is normalized, not raw.
        return "\u001b[32mNamed by the model\u001b[0m";
      },
    },
  });
  try {
    await host.updateSettings({ general: { providerTitles: true } });
    assert.equal((await host.readSettings()).settings.general.providerTitles, true);
    const id = await host.createSession(await firstWorkspaceId(host));
    const result = await host.submitSession(id, "explain the title pipeline", "title-on-1");
    assert.equal(result.status, "done");
    // The summary and the open view both carry the provider title without a reload.
    await waitUntil("the provider title in the list", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === id);
      return summary?.title === "Named by the model";
    });
    const view = await firstView(host, id);
    assert.equal(view.title, "Named by the model");

    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call?.provider, MOCK_PROVIDER_ID);
    assert.equal(call?.modelId, MOCK_MODEL_ID);
    assert.equal(call?.maxTokens, 64);
    assert.equal(call?.reasoning, "minimal");
    assert.match(call?.systemPrompt ?? "", /You name chat sessions/);
    assert.deepEqual(call?.messages, [{ role: "user", text: "explain the title pipeline" }]);
    assert.equal(call?.signal.aborted, false);

    // The durable record states the request before its outcome.
    const requests = await committedTitleRequests(dir);
    assert.equal(requests.length, 2);
    const pending = requests[0];
    assert.equal(pending?.["status"], "pending");
    assert.equal(pending?.["provider"], MOCK_PROVIDER_ID);
    assert.equal(pending?.["modelId"], MOCK_MODEL_ID);
    assert.equal(pending?.["systemPrompt"], call?.systemPrompt);
    assert.deepEqual(pending?.["messages"], [{ role: "user", text: "explain the title pipeline" }]);
    assert.equal(pending?.["maxTokens"], 64);
    assert.equal(pending?.["reasoning"], "minimal");
    assert.equal(typeof pending?.["startedAt"], "number");
    assert.equal(requests[1]?.["status"], "completed");
    assert.equal(requests[1]?.["text"], "Named by the model");

    // The accepted title cites the exact committed entry and the same route.
    const title = (await committedTitleDocuments(dir)).at(-1);
    assert.equal(title?.["source"], "provider");
    assert.equal(title?.["title"], "Named by the model");
    assert.deepEqual(title?.["route"], {
      provider: MOCK_PROVIDER_ID,
      modelId: MOCK_MODEL_ID,
    });
    assert.deepEqual(title?.["messageEntryIds"], [userEntryId(view)]);

    // One request per fresh session: a later prompt changes neither the title nor the count.
    await host.submitSession(id, "a second prompt", "title-on-2");
    assert.equal(calls.length, 1);
    const after = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(after?.title, "Named by the model");
    assert.equal((await committedTitleRequests(dir)).length, 2);
  } finally {
    await host.close();
  }
});

test("a failed provider title keeps the fallback and records the failure", async () => {
  const dir = await tempDir();
  const calls: TitleGenerationRequest[] = [];
  const host = await openTestHost({
    dataDir: dir,
    titleGenerator: {
      async generate(request) {
        calls.push(request);
        throw new Error("the title provider refused");
      },
    },
  });
  try {
    await host.updateSettings({ general: { providerTitles: true } });
    const id = await host.createSession(await firstWorkspaceId(host));
    // The auxiliary failure never reaches the submission: the run answers normally.
    const result = await host.submitSession(id, "fallback stays", "title-fail-1");
    assert.equal(result.status, "done");
    await waitUntil("the failed request record", async () => {
      const requests = await committedTitleRequests(dir);
      return requests.at(-1)?.["status"] === "failed";
    });
    const requests = await committedTitleRequests(dir);
    assert.equal(requests[0]?.["status"], "pending");
    assert.equal(requests.at(-1)?.["error"], "the title provider refused");
    assert.equal(calls.length, 1);
    const summary = (await host.listSessions()).find((session) => session.id === id);
    assert.equal(summary?.title, "fallback stays");
    const title = (await committedTitleDocuments(dir)).at(-1);
    assert.equal(title?.["source"], "fallback");
    assert.equal(title?.["title"], "fallback stays");
  } finally {
    await host.close();
  }
});

test("a subagent child never schedules a provider title", async () => {
  const dir = await tempDir();
  const calls: TitleGenerationRequest[] = [];
  let parentStep = 0;
  const host = await openTestHost({
    dataDir: dir,
    titleGenerator: {
      async generate(request) {
        calls.push(request);
        return "Parent provider title";
      },
    },
    reply: (prompt: string) => {
      if (prompt.includes("CHILD_MARKER")) return "child done";
      parentStep += 1;
      if (parentStep === 1) {
        return toolTurn(
          "subagent_fork",
          { description: "title child", prompt: "do CHILD_MARKER please" },
          "title-fork-1",
        );
      }
      return "parent done";
    },
  });
  try {
    await host.updateSettings({ general: { providerTitles: true } });
    await host.submit("delegate the child", "title-fork-1");
    await waitUntil("the child session", async () =>
      (await host.listSessions()).some((session) => session.origin === "subagent"),
    );
    const child = (await host.listSessions()).find((session) => session.origin === "subagent");
    assert.ok(child !== undefined);
    await waitUntil("the child run", async () => {
      const summary = (await host.listSessions()).find((session) => session.id === child.id);
      return summary?.runStatus === "completed" && summary.title !== undefined;
    });
    await waitUntil("the parent provider title", async () => {
      const summary = (await host.listSessions()).find(
        (session) => session.id === host.rootSessionId,
      );
      return summary?.title === "Parent provider title";
    });
    // Exactly one auxiliary request: the parent's. The child's title is the description
    // the delegation recorded, and no request was fired for it.
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.messages, [{ role: "user", text: "delegate the child" }]);
    const childSummary = (await host.listSessions()).find((session) => session.id === child.id);
    assert.equal(childSummary?.title, "title child");
    // A fork inherits the parent's record (`fork: "current"`), so its journal carries the
    // copied value; distinct request starts still prove one model call was made.
    const requests = await committedTitleRequests(dir);
    assert.equal(new Set(requests.map((request) => request["startedAt"])).size, 1);
  } finally {
    await host.close();
  }
});
