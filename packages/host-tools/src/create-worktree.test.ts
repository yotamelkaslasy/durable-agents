import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import type { WorktreeError } from "@durable-agents/host-workspace";
import { confinedEnv } from "@durable-agents/host-workspace";
import { Value } from "typebox/value";
import { createWorktreeTool, type CreateWorktreeToolOptions } from "./create-worktree.js";
import { directoryChangeNotice, type DirectoryChange } from "./working-directory.js";
import type { ToolContext } from "./types.js";

const CREATED = {
  path: "/workspace/.agents/worktrees/auth-spike",
  branch: "auth-spike",
  baseCommit: "1234567890abcdef",
};

function fixture(
  options: {
    root?: string;
    stored?: string;
    missingEnv?: boolean;
    commitError?: Error;
    noticeError?: Error;
    count?: number;
    countError?: boolean;
    error?: WorktreeError;
  } = {},
) {
  const events: string[] = [];
  const notices: DirectoryChange[] = [];
  const reports: unknown[] = [];
  const calls: {
    root: string;
    options: Parameters<CreateWorktreeToolOptions["primitive"]["createGitWorktree"]>[1];
  }[] = [];
  const draft = { cwd: options.stored ?? "" };
  const env = confinedEnv("/workspace");
  const api = {
    conversationId: 7,
    env: options.missingEnv ? undefined : env,
    agent: async () => ({ cwd: options.root }),
    snapshot: async () => ({ ...draft }),
    commit: async (write: (tx: { doc: () => Promise<typeof draft> }) => Promise<void>) => {
      events.push("commit");
      if (options.commitError) throw options.commitError;
      await write({ doc: async () => draft });
    },
  } as unknown as ToolExecutionApi;
  const primitive: CreateWorktreeToolOptions["primitive"] = {
    async createGitWorktree(root, input) {
      calls.push({ root, options: input });
      events.push("create");
      return options.error === undefined
        ? { ok: true, value: CREATED }
        : { ok: false, error: options.error };
    },
    async countPoolCheckouts(root) {
      assert.equal(root, options.root);
      events.push("count");
      if (options.countError) throw new Error("count unavailable");
      return options.count;
    },
  };
  const tool = createWorktreeTool({
    primitive,
    onChanged(change) {
      events.push("notice");
      notices.push(change);
      assert.equal(draft.cwd, CREATED.path, "commit precedes notice");
      if (options.noticeError) throw options.noticeError;
    },
    onReport: (error) => reports.push(error),
  });
  return { tool, api, env, draft, events, notices, reports, calls };
}

const context = { abortSignal: new AbortController().signal } as unknown as ToolContext;

test("the worktree schema requires name but leaves typed validation to the primitive", () => {
  const { tool } = fixture();
  assert.equal(Value.Check(tool.parameters, {}), false);
  assert.equal(Value.Check(tool.parameters, { name: "../BAD", from: "-invalid" }), true);
  assert.equal(Object.hasOwn(tool.parameters.properties.name, "pattern"), false);
  assert.equal(Object.hasOwn(tool.parameters.properties.name, "maxLength"), false);
  assert.ok(tool.structuredOutputSchema);
  assert.equal(Value.Check(tool.structuredOutputSchema, CREATED), true);
  assert.equal(Value.Check(tool.structuredOutputSchema, { ...CREATED, poolCount: 2 }), true);
  assert.equal(Value.Check(tool.structuredOutputSchema, { path: CREATED.path }), false);
  assert.match(tool.description, /\.agents\/worktrees/);
  assert.match(tool.description, /working_directory \{ cd \}/);
});

test("creation uses the bound root, forwards the call env and cancellation, commits before notice and count", async () => {
  const f = fixture({ root: "/workspace", stored: "/workspace/other", count: 2 });
  const result = await f.tool.execute({ name: "auth-spike", from: "v1.2.3" }, f.api, context);
  assert.deepEqual(f.events, ["create", "commit", "notice", "count"]);
  assert.equal(f.calls[0]?.root, "/workspace");
  assert.deepEqual(f.calls[0]?.options, {
    name: "auth-spike",
    from: "v1.2.3",
    signal: context.abortSignal,
    context,
    env: f.env,
  });
  assert.deepEqual(f.notices, [
    {
      sessionId: "7",
      previous: "/workspace/other",
      next: CREATED.path,
      recovered: false,
      notice: directoryChangeNotice("/workspace/other", CREATED.path),
    },
  ]);
  assert.deepEqual(result.details, { ...CREATED, poolCount: 2 });
  assert.deepEqual(result.structuredOutput, result.details);
  assert.deepEqual(result.output, [
    {
      type: "text",
      text: `Created auth-spike at 1234567 in ${CREATED.path} (2 checkouts in the pool)`,
    },
  ]);
});

test("an absent stored directory uses the workspace root and omitted from stays omitted", async () => {
  const f = fixture({ root: "/workspace" });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
  assert.equal(f.notices[0]?.previous, "/workspace");
  assert.equal(Object.hasOwn(f.calls[0]?.options ?? {}, "from"), false);
  assert.deepEqual(result.details, CREATED);
});

test("missing workspace or environment refuses without calling the primitive", async () => {
  for (const [options, code, message] of [
    [{}, "WORKTREE_NO_WORKSPACE", "Cannot create a worktree: no workspace is attached."],
    [
      { root: "/workspace", missingEnv: true },
      "WORKTREE_COMMAND_FAILED",
      "Cannot create a worktree: missing execution environment for /workspace.",
    ],
  ] as const) {
    const f = fixture(options);
    const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
    assert.equal(result.isError, true);
    assert.equal((result.details as { code: string }).code, code);
    assert.deepEqual(result.output, [{ type: "text", text: message }]);
    assert.deepEqual(f.events, []);
  }
});

test("all five refusal codes preserve their typed details and never commit or count", async () => {
  for (const code of [
    "WORKTREE_NO_WORKSPACE",
    "WORKTREE_INVALID_INPUT",
    "WORKTREE_EXISTS",
    "WORKTREE_UNRESOLVED",
    "WORKTREE_COMMAND_FAILED",
  ] as const) {
    const error: WorktreeError = {
      code,
      message: "field name: refused",
      field: "name",
      path: CREATED.path,
      retained: true,
      ...(code === "WORKTREE_COMMAND_FAILED" ? { diagnostic: "git failure" } : {}),
    };
    const f = fixture({ root: "/workspace", error });
    const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
    const { message: _message, ...details } = error;
    assert.deepEqual(result.details, details);
    assert.equal(result.isError, true);
    assert.deepEqual(f.events, ["create"]);
  }
});

test("a failed directory commit names the retained checkout and emits neither notice nor count", async () => {
  const f = fixture({ root: "/workspace", commitError: new Error("commit failed") });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
  assert.deepEqual(f.events, ["create", "commit"]);
  assert.equal(f.draft.cwd, "");
  assert.deepEqual(result.details, {
    code: "WORKTREE_COMMAND_FAILED",
    path: CREATED.path,
    retained: true,
  });
  assert.deepEqual(result.output, [
    {
      type: "text",
      text: `Created ${CREATED.path}, but the session directory could not be recorded: commit failed.`,
    },
  ]);
});

test("a failed notice is reported and does not fail the committed call", async () => {
  const error = new Error("notice failed");
  const f = fixture({ root: "/workspace", noticeError: error, count: 1 });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
  assert.equal(result.isError, undefined);
  assert.equal(f.draft.cwd, CREATED.path);
  assert.deepEqual(f.reports, [error]);
  assert.deepEqual(f.events, ["create", "commit", "notice", "count"]);
});

test("failed pool counts are absent from the result and success sentence", async () => {
  for (const countError of [false, true]) {
    const f = fixture({ root: "/workspace", countError });
    const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
    assert.deepEqual(result.details, CREATED);
    assert.deepEqual(result.output, [
      { type: "text", text: `Created auth-spike at 1234567 in ${CREATED.path}` },
    ]);
  }
});

test("failure diagnostics and messages lose ANSI and control bytes", async () => {
  const f = fixture({
    root: "/workspace",
    error: {
      code: "WORKTREE_COMMAND_FAILED",
      message: "git: \u001b[31mfailed\u001b[0m\u0000",
      diagnostic: "\u001b[31mfailed\u001b[0m\u0000",
    },
  });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
  assert.deepEqual(result.output, [{ type: "text", text: "git: failed" }]);
  assert.deepEqual(result.details, { code: "WORKTREE_COMMAND_FAILED", diagnostic: "failed" });
});

test("an injected post-start abort retains the checkout details and never commits, notifies or counts", async () => {
  const error: WorktreeError = {
    code: "WORKTREE_COMMAND_FAILED",
    path: CREATED.path,
    retained: true,
    diagnostic: "git worktree add aborted after start",
    message: `Cannot create a worktree: git aborted after starting ${CREATED.path}.`,
  };
  const f = fixture({ root: "/workspace", error });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, context);
  assert.equal(result.isError, true);
  assert.deepEqual(result.details, {
    code: error.code,
    path: CREATED.path,
    retained: true,
    diagnostic: error.diagnostic,
  });
  assert.deepEqual(result.output, [{ type: "text", text: error.message }]);
  assert.deepEqual(f.events, ["create"]);
  assert.equal(f.draft.cwd, "");
  assert.deepEqual(f.notices, []);
  assert.deepEqual(f.reports, []);
});

test("an abort observed after creation never commits the directory", async () => {
  const controller = new AbortController();
  controller.abort();
  const f = fixture({ root: "/workspace" });
  const result = await f.tool.execute({ name: "auth-spike" }, f.api, {
    abortSignal: controller.signal,
  } as unknown as ToolContext);
  assert.deepEqual(f.events, ["create"]);
  assert.deepEqual(result.details, {
    code: "WORKTREE_COMMAND_FAILED",
    path: CREATED.path,
    retained: true,
  });
});
