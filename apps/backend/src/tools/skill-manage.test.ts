import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Decisions } from "@durable-agents/host-interaction";
import { createFileSystemSkills } from "@durable-agents/host-skills";
import { PermissionDoc } from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
  waitUntil,
} from "./test-harness.js";

/**
 * Real-host acceptance for the authoring tool: `ask` parks the batch at the approval
 * broker before any file is written, `auto` runs it, `read-only` refuses it, and a
 * batch that fails halfway leaves the library untouched.
 */

after(cleanupTempDirs);

function createOperation(name: string): {
  action: string;
  name: string;
  description: string;
  body: string;
} {
  return {
    action: "create",
    name,
    description: name + " routing",
    body: name + " body.",
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

test("ask parks skill_manage at the approval broker before any file is written", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const decisions = new Decisions();
  const host = await openToolHarness({
    workspace,
    decisions,
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
    reply: scripted([
      toolTurn("skill_manage", { operations: [createOperation("alpha")] }, "manage-ask"),
    ]),
  });
  try {
    await host.harness.commit(async (tx) => {
      const draft = await tx.doc(PermissionDoc, host.conversationId);
      draft.preset = "ask";
    }, BACKGROUND_CONTEXT);
    const run = host.run("remember this procedure", "skill-manage-ask");
    await waitUntil(() => decisions.pendingApproval(String(host.conversationId)) !== undefined);
    const approval = decisions.pendingApproval(String(host.conversationId));
    assert.ok(approval !== undefined);
    assert.equal(approval.toolName, "skill_manage");
    assert.match(approval.summary, /skill_manage/);
    // Nothing reached the library while the reader decides.
    assert.equal(await exists(join(dataDir, "skills", "alpha")), false);
    assert.equal(decisions.resolveApproval(approval.id, true), true);
    await run;
    const result = (await host.toolResults()).at(-1);
    assert.ok(result !== undefined);
    assert.equal(result.isError, false);
    assert.match(textOf(result), /create `alpha`/);
    assert.match(
      await readFile(join(dataDir, "skills", "alpha", "SKILL.md"), "utf8"),
      /alpha body\./,
    );
  } finally {
    await host.close();
  }
});

test("auto applies the batch with no approval", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const decisions = new Decisions();
  const host = await openToolHarness({
    workspace,
    decisions,
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
    reply: scripted([
      toolTurn("skill_manage", { operations: [createOperation("beta")] }, "manage-auto"),
    ]),
  });
  try {
    await host.run("remember this procedure", "skill-manage-auto");
    assert.equal(decisions.pendingApproval(String(host.conversationId)), undefined);
    const result = (await host.toolResults()).at(-1);
    assert.ok(result !== undefined);
    assert.equal(result.isError, false);
    assert.equal(await exists(join(dataDir, "skills", "beta", "SKILL.md")), true);
  } finally {
    await host.close();
  }
});

test("read-only refuses skill_manage and writes nothing", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const host = await openToolHarness({
    workspace,
    decisions: new Decisions(),
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
    reply: scripted([
      toolTurn("skill_manage", { operations: [createOperation("gamma")] }, "manage-read-only"),
    ]),
  });
  try {
    await host.harness.commit(async (tx) => {
      const draft = await tx.doc(PermissionDoc, host.conversationId);
      draft.preset = "read-only";
    }, BACKGROUND_CONTEXT);
    await host.run("remember this procedure", "skill-manage-read-only");
    const result = (await host.toolResults()).at(-1);
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /read-only/);
    assert.equal(await exists(join(dataDir, "skills", "gamma")), false);
  } finally {
    await host.close();
  }
});

test("a batch with one bad operation leaves the library untouched", async () => {
  const workspace = await tempDir();
  const dataDir = await tempDir();
  const userAgentsHome = await tempDir();
  const host = await openToolHarness({
    workspace,
    skills: createFileSystemSkills({ dataDir, userAgentsHome }),
    reply: scripted([
      toolTurn(
        "skill_manage",
        {
          operations: [
            createOperation("half"),
            { action: "patch", name: "missing", oldString: "a", newString: "b" },
          ],
        },
        "manage-rollback",
      ),
    ]),
  });
  try {
    await host.run("remember this procedure", "skill-manage-rollback");
    const result = (await host.toolResults()).at(-1);
    assert.ok(result !== undefined);
    assert.equal(result.isError, true);
    assert.match(textOf(result), /unknown_skill/);
    assert.equal(await exists(join(dataDir, "skills", "half")), false);
  } finally {
    await host.close();
  }
});
