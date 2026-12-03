import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonObject } from "@earendil-works/pi-durable";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";
import { readTodos, TodosDoc } from "@durable-agents/host-tools";

after(cleanupTempDirs);

test("todo_write replaces the whole list, trims each item, and stores it", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "todo_write",
        {
          todos: [
            { content: "  Ship the spec  ", status: "in_progress" },
            { content: "Write the tools", status: "completed" },
          ],
        },
        "todos-1",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("plan the work", "todos-replace");
    const results = await harness.toolResults();
    assert.equal(results.length, 1);
    const result = results[0];
    assert.ok(result);
    assert.equal(result.isError, false);
    assert.equal(textOf(result), "Updated todo list: 0 pending, 1 in progress, 1 completed.");
    assert.deepEqual(result.details, {
      todos: [
        { content: "Ship the spec", status: "in_progress" },
        { content: "Write the tools", status: "completed" },
      ],
      counts: { pending: 0, inProgress: 1, completed: 1 },
      summary: "Updated todo list: 0 pending, 1 in progress, 1 completed.",
    });
    assert.deepEqual(await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT), [
      { content: "Ship the spec", status: "in_progress" },
      { content: "Write the tools", status: "completed" },
    ]);
  } finally {
    await harness.close();
  }
});

test("a malformed stored plan is absent, not a throw", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({ workspace, reply: scripted(["done"]) });
  try {
    await harness.harness.commit(async (tx) => {
      const draft = await tx.doc(TodosDoc, harness.conversationId);
      (draft as { todos: unknown }).todos = "not a list";
    }, BACKGROUND_CONTEXT);
    assert.equal(
      await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );

    await harness.harness.commit(async (tx) => {
      const draft = await tx.doc(TodosDoc, harness.conversationId);
      (draft as { todos: unknown }).todos = [{ content: "ok", status: "doing" }];
    }, BACKGROUND_CONTEXT);
    assert.equal(
      await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );

    await harness.harness.commit(async (tx) => {
      const draft = await tx.doc(TodosDoc, harness.conversationId);
      (draft as { todos: unknown }).todos = [{ content: 42, status: "pending" }];
    }, BACKGROUND_CONTEXT);
    assert.equal(
      await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );
  } finally {
    await harness.close();
  }
});

test("a da.todos write is not mounted in the conversation view: readTodos is the producer", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("todo_write", { todos: [{ content: "kept", status: "pending" }] }, "todos-1"),
      "done",
    ]),
  });
  try {
    await harness.run("plan", "todos-mount");
    // `ConversationView.docs` mounts only the built-in `pi.*` documents
    // (@earendil-works/pi-durable/dist/harness/view.js:13-20), so a host that reads
    // `view.docs["da.todos"]` would never see this write.
    assert.equal((await harness.mountedDocKinds()).includes("da.todos"), false);
    assert.deepEqual(await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT), [
      { content: "kept", status: "pending" },
    ]);
  } finally {
    await harness.close();
  }
});

test("a second call replaces the previous list whole", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("todo_write", { todos: [{ content: "first", status: "pending" }] }, "todos-1"),
      "done",
      toolTurn("todo_write", { todos: [{ content: "second", status: "completed" }] }, "todos-2"),
      "done",
    ]),
  });
  try {
    await harness.run("first", "todos-first");
    await harness.run("second", "todos-second");
    assert.deepEqual(await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT), [
      { content: "second", status: "completed" },
    ]);
  } finally {
    await harness.close();
  }
});

test("a whitespace-only item is refused and the stored list is untouched", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("todo_write", { todos: [{ content: "kept", status: "pending" }] }, "todos-1"),
      "done",
      toolTurn("todo_write", { todos: [{ content: "   ", status: "pending" }] }, "todos-2"),
      "done",
    ]),
  });
  try {
    await harness.run("first", "todos-keep");
    await harness.run("second", "todos-blank");
    const results = await harness.toolResults();
    const refused = results[1];
    assert.ok(refused);
    assert.equal(refused.isError, true);
    assert.equal(
      textOf(refused),
      "invalid todo: `content` must be a non-empty string; the list was not updated",
    );
    assert.deepEqual(await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT), [
      { content: "kept", status: "pending" },
    ]);
  } finally {
    await harness.close();
  }
});

test("duplicate content is refused with the reference's own sentence", async () => {
  const workspace = await tempDir();
  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn(
        "todo_write",
        {
          todos: [
            { content: "same", status: "pending" },
            { content: " same ", status: "completed" },
          ],
        },
        "todos-1",
      ),
      "done",
    ]),
  });
  try {
    await harness.run("dup", "todos-dup");
    const result = (await harness.toolResults())[0];
    assert.ok(result);
    assert.equal(result.isError, true);
    assert.equal(
      textOf(result),
      'invalid todos: duplicate content "same"; the list was not updated',
    );
    assert.equal(
      await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
      undefined,
    );
  } finally {
    await harness.close();
  }
});

test("the harness refuses an over-long list or item and an unknown status before execute", async () => {
  const cases: readonly { readonly name: string; readonly todos: JsonObject[] }[] = [
    {
      name: "31 items",
      todos: Array.from({ length: 31 }, (_value, index) => ({
        content: `item ${index}`,
        status: "pending",
      })),
    },
    { name: "an over-long item", todos: [{ content: "x".repeat(201), status: "pending" }] },
    { name: "an unknown status", todos: [{ content: "ok", status: "doing" }] },
  ];
  for (const testCase of cases) {
    const workspace = await tempDir();
    const harness = await openToolHarness({
      workspace,
      reply: scripted([toolTurn("todo_write", { todos: testCase.todos }, "todos-1"), "done"]),
    });
    try {
      await harness.run("invalid", `todos-${testCase.name}`);
      const result = (await harness.toolResults())[0];
      assert.ok(result, testCase.name);
      assert.equal(result.isError, true, testCase.name);
      assert.equal(
        await readTodos(harness.harness, harness.conversationId, BACKGROUND_CONTEXT),
        undefined,
        testCase.name,
      );
    } finally {
      await harness.close();
    }
  }
});
