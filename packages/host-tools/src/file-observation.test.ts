import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  FileError,
  err,
  ok,
  type ExecutionEnv,
  type FileInfo,
} from "@earendil-works/pi-durable/env";
import {
  DIFF_BASIS_MAX_BYTES,
  FILE_NOT_OBSERVED,
  FILE_STALE_VERSION,
  withFileObservation,
  withShellObservation,
  type FileObservationHooks,
  type FileTouch,
} from "./file-observation.js";

/** A tiny in-memory file store the wrappers can observe and the fake tools can mutate. */
class FakeFiles {
  readonly files = new Map<string, { content: string; mtimeMs: number }>();
  /** Canonical paths for files whose stored path is not already canonical. */
  readonly canonical = new Map<string, string>();
  /** Sizes that stand in for a file bigger than the stored content (see `DIFF_BASIS_MAX_BYTES`). */
  readonly declaredSizes = new Map<string, number>();
  /** Paths whose text read fails while `fileInfo` still succeeds. */
  readonly failingReads = new Set<string>();
  /** Every `readTextFile` call in order, so a test can prove where the wrapper read. */
  readonly textReads: string[] = [];

  constructor(initial: Record<string, string> = {}) {
    for (const [path, content] of Object.entries(initial)) {
      this.files.set(path, { content, mtimeMs: 1 });
    }
  }

  write(path: string, content: string): void {
    this.files.set(path, { content, mtimeMs: (this.files.get(path)?.mtimeMs ?? 0) + 1 });
  }

  info(path: string): FileInfo | undefined {
    const file = this.files.get(path);
    if (file === undefined) return undefined;
    return {
      name: path.split("/").at(-1) ?? path,
      path,
      kind: "file",
      size: this.declaredSizes.get(path) ?? Buffer.byteLength(file.content, "utf8"),
      mtimeMs: file.mtimeMs,
    };
  }

  /** The slice of `ExecutionEnv` these wrappers read. */
  env(): ExecutionEnv {
    const missing = (path: string): FileError =>
      new FileError("not_found", `not found: ${path}`, path);
    return {
      id: "test",
      cwd: "/ws",
      canonicalPath: async (path: string) =>
        this.info(path) === undefined ? err(missing(path)) : ok(this.canonical.get(path) ?? path),
      absolutePath: async (path: string) => ok(path.startsWith("/") ? path : `/ws/${path}`),
      fileInfo: async (path: string) => {
        const info = this.info(path);
        return info === undefined ? err(missing(path)) : ok(info);
      },
      readTextFile: async (path: string) => {
        this.textReads.push(path);
        if (this.failingReads.has(path)) {
          return err(new FileError("unknown", `cannot read: ${path}`, path));
        }
        const file = this.files.get(path);
        return file === undefined ? err(missing(path)) : ok(file.content);
      },
    } as unknown as ExecutionEnv;
  }
}

type ToolExecutor = (args: Record<string, unknown>) => Promise<ToolExecutionResult>;

function fakeTool(name: string, execute: ToolExecutor): ToolRegistration {
  const registration = {
    name,
    execute: async (args: Record<string, unknown>) => execute(args),
  };
  return registration as unknown as ToolRegistration;
}

function fakeApi(files: FakeFiles, conversationId = 9): ToolExecutionApi {
  return { env: files.env(), conversationId } as unknown as ToolExecutionApi;
}

function result(output: string, isError = false): ToolExecutionResult {
  return { output: [{ type: "text", text: output }], ...(isError ? { isError: true } : {}) };
}

type Observation =
  | { readonly kind: "absent" }
  | { readonly kind: "file"; readonly size: number; readonly mtimeMs: number };

function observations(): Map<string, Map<string, Observation>> {
  return new Map();
}

test("a successful read reports its canonical path and session id", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const seen: { sessionId: string; path: string }[] = [];
  const read = withFileObservation(
    fakeTool("read", async () => result("hello")),
    observations(),
    {
      onFileTouched: (sessionId, path) => {
        seen.push({ sessionId, path });
      },
    },
  );
  const executed = await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(executed.isError, undefined);
  assert.deepEqual(seen, [{ sessionId: "9", path: "/ws/notes.md" }]);
});

test("a failed read, write or edit never reports a touch", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const touches: FileTouch[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (sessionId, path) => {
      touches.push({ sessionId, path, tool: "read" });
    },
  };
  const read = withFileObservation(
    fakeTool("read", async () => result("denied", true)),
    observations(),
    hooks,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.deepEqual(touches, []);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("stale", true)),
    observations(),
    hooks,
  );
  const notObserved = await edit.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(notObserved.isError, true);
  assert.match(
    ((notObserved.details as { error?: string } | undefined) ?? {}).error ?? "",
    /read the file first|Read the file again/,
  );
  assert.deepEqual(touches, []);
});

test("a failed read records no observation, so a later write is not observed", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("not text", true)),
    observed,
  );
  const refusedRead = await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(refusedRead.isError, true);

  // A refused read never handed the model the file, so its write is not observed either.
  const write = withFileObservation(
    fakeTool("write", async () => result("written")),
    observed,
  );
  const refusedWrite = await write.execute(
    { path: "/ws/notes.md", content: "changed" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refusedWrite.isError, true);
  assert.equal((refusedWrite.details as { code?: unknown } | undefined)?.code, FILE_NOT_OBSERVED);
  assert.deepEqual(files.textReads, []);
});

test("a successful write and edit report the canonical path after the read-before-mutate gate", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const touches: string[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (_sessionId, path) => {
      touches.push(path);
    },
  };
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("hello")),
    observed,
    hooks,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);

  const write = withFileObservation(
    fakeTool("write", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("written");
    }),
    observed,
    hooks,
  );
  await write.execute({ path: "/ws/notes.md", content: "changed" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("edited");
    }),
    observed,
    hooks,
  );
  await edit.execute({ path: "/ws/notes.md", content: "edited" }, fakeApi(files), {} as never);
  assert.deepEqual(touches, ["/ws/notes.md", "/ws/notes.md", "/ws/notes.md"]);
});

test("an in-bound write reads the before-content once and carries its diff and touch", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "before\n" });
  // Exactly at the bound is still inside the gate: upstream's own bound is exclusive.
  files.declaredSizes.set("/ws/notes.md", DIFF_BASIS_MAX_BYTES);
  const touches: string[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (_sessionId, path) => {
      touches.push(path);
    },
  };
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("before\n")),
    observed,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.deepEqual(files.textReads, []);

  const write = withFileObservation(
    fakeTool("write", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("written");
    }),
    observed,
    hooks,
  );
  const written = await write.execute(
    { path: "/ws/notes.md", content: "after\n" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(written.isError, undefined);
  assert.deepEqual(files.textReads, ["/ws/notes.md"]);
  const writeDetails = written.details as
    | { readonly path?: unknown; readonly diff?: unknown }
    | undefined;
  assert.equal(writeDetails?.path, "/ws/notes.md");
  assert.match(String(writeDetails?.diff), /-before\n\+after/);
  assert.deepEqual(touches, ["/ws/notes.md"]);
});

test("a write over the diff basis never reads the before-content and carries no diff", async () => {
  const files = new FakeFiles({ "/ws/large.md": "stored\n" });
  files.declaredSizes.set("/ws/large.md", DIFF_BASIS_MAX_BYTES + 1);
  const touches: FileTouch[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (sessionId, path) => {
      touches.push({ sessionId, path, tool: "write" });
    },
  };
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("stored\n")),
    observed,
  );
  await read.execute({ path: "/ws/large.md" }, fakeApi(files), {} as never);

  const write = withFileObservation(
    fakeTool("write", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("written");
    }),
    observed,
    hooks,
  );
  const written = await write.execute(
    { path: "/ws/large.md", content: "changed\n" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(written.isError, undefined);
  assert.deepEqual(files.textReads, []);
  assert.equal((written.details as { diff?: unknown } | undefined)?.diff, undefined);
  assert.equal(files.files.get("/ws/large.md")?.content, "changed\n");
  assert.deepEqual(touches, [{ sessionId: "9", path: "/ws/large.md", tool: "write" }]);
});

test("an edit never reads the before-content", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello\n" });
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("hello\n")),
    observed,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);

  let readsBeforeEdit = -1;
  const edit = withFileObservation(
    fakeTool("edit", async (args) => {
      readsBeforeEdit = files.textReads.length;
      files.write(String(args.path), String(args.content));
      return result("edited");
    }),
    observed,
  );
  const edited = await edit.execute(
    { path: "/ws/notes.md", content: "edited\n" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(edited.isError, undefined);
  assert.equal(readsBeforeEdit, 0);
  assert.deepEqual(files.textReads, []);
});

test("a failed in-bound before-content read still refuses the observed version", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello\n" });
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("hello\n")),
    observed,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  files.failingReads.add("/ws/notes.md");

  const write = withFileObservation(
    fakeTool("write", async () => result("written")),
    observed,
  );
  const refused = await write.execute(
    { path: "/ws/notes.md", content: "changed\n" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refused.isError, true);
  assert.deepEqual(refused.details, {
    code: FILE_STALE_VERSION,
    error:
      "Cannot write /ws/notes.md: the file could not be re-read for a safe change. Read it again before retrying.",
  });
  assert.deepEqual(files.textReads, ["/ws/notes.md"]);
});

test("a write that creates a file reports the canonical path once it exists", async () => {
  const files = new FakeFiles();
  files.canonical.set("/ws/new.md", "/canonical/new.md");
  const touches: FileTouch[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (sessionId, path) => {
      touches.push({ sessionId, path, tool: "write" });
    },
  };
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => {
      throw new FileError("not_found", "missing", "/ws/new.md");
    }),
    observed,
    hooks,
  );
  await assert.rejects(read.execute({ path: "/ws/new.md" }, fakeApi(files), {} as never));
  const write = withFileObservation(
    fakeTool("write", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("written");
    }),
    observed,
    hooks,
  );
  await write.execute({ path: "/ws/new.md", content: "new" }, fakeApi(files), {} as never);
  assert.deepEqual(touches, [{ sessionId: "9", path: "/canonical/new.md", tool: "write" }]);
});

test("a refused mutation reports no touch", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const touches: FileTouch[] = [];
  const write = withFileObservation(
    fakeTool("write", async () => result("written")),
    observations(),
    {
      onFileTouched: (_sessionId, path) => {
        touches.push({ sessionId: "9", path, tool: "write" });
      },
    },
  );
  const refused = await write.execute(
    { path: "/ws/notes.md", content: "changed" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refused.isError, true);
  assert.deepEqual(refused.details, {
    code: FILE_NOT_OBSERVED,
    error: "Cannot write /ws/notes.md: read the file first. Re-read it, then retry the change.",
  });
  assert.deepEqual(touches, []);
});

test("a throwing or rejecting touch callback is reported and never fails the tool result", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const reported: FileTouch[] = [];
  const read = withFileObservation(
    fakeTool("read", async () => result("hello")),
    observations(),
    {
      onFileTouched: () => {
        throw new Error("reconciler failed");
      },
      onFileTouchedError: (error, touch) => {
        assert.match(String(error), /reconciler failed/);
        reported.push(touch);
      },
    },
  );
  const executed = await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.deepEqual(executed.output, [{ type: "text", text: "hello" }]);
  assert.deepEqual(reported, [{ sessionId: "9", path: "/ws/notes.md", tool: "read" }]);

  const rejecting = withFileObservation(
    fakeTool("read", async () => result("hello")),
    observations(),
    {
      onFileTouched: async () => {
        throw new Error("async reconciler failed");
      },
      onFileTouchedError: (error) => {
        assert.match(String(error), /async reconciler failed/);
      },
    },
  );
  const rejected = await rejecting.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(rejected.isError, undefined);

  // No reporter: the failure is swallowed so the result still commits.
  const unreported = withFileObservation(
    fakeTool("read", async () => result("hello")),
    observations(),
    {
      onFileTouched: () => {
        throw new Error("nobody listens");
      },
    },
  );
  const swallowed = await unreported.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(swallowed.isError, undefined);
});

test("no touch is reported without an observer, an environment or a known path", async () => {
  const touches: string[] = [];
  const hooks: FileObservationHooks = {
    onFileTouched: (_sessionId, path) => {
      touches.push(path);
    },
  };
  const read = withFileObservation(
    fakeTool("read", async (args) =>
      String(args.path).includes("missing") ? result("not found", true) : result("hello"),
    ),
    observations(),
    hooks,
  );
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  // No environment: the wrapper passes the call through without observing or touching.
  await read.execute(
    { path: "/ws/notes.md" },
    { conversationId: 9 } as ToolExecutionApi,
    {} as never,
  );
  // A failing read of a missing file: no successful tool call, so no touch.
  await read.execute({ path: "/ws/missing.md" }, fakeApi(files), {} as never);
  assert.deepEqual(touches, []);
});

test("a non-file tool is returned unchanged", () => {
  const tool = fakeTool("bash", async () => result("ok"));
  assert.equal(withFileObservation(tool, observations()), tool);
});

test("a touch uses the requested string when the cache is already populated for another session", async () => {
  const files = new FakeFiles({ "/ws/a.md": "a", "/ws/b.md": "b" });
  const sessions: string[] = [];
  const read = withFileObservation(
    fakeTool("read", async () => result("x")),
    observations(),
    {
      onFileTouched: (sessionId) => {
        sessions.push(sessionId);
      },
    },
  );
  await read.execute({ path: "/ws/a.md" }, fakeApi(files, 21), {} as never);
  await read.execute({ path: "/ws/b.md" }, fakeApi(files, 22), {} as never);
  assert.deepEqual(sessions, ["21", "22"]);
});

test("a simple shell read satisfies a later edit, exactly as the read tool does", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("hello")),
    observed,
  );
  const ran = await bash.execute({ command: "cat notes.md" }, fakeApi(files), {} as never);
  assert.equal(ran.isError, undefined);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const edited = await edit.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(edited.isError, undefined);
});

test("a compound shell read satisfies a later edit, exactly as the read tool does", async () => {
  const files = new FakeFiles({ "/ws/a.md": "aaa", "/ws/b.md": "bbb" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("aaa\n====\nbbb")),
    observed,
  );
  const ran = await bash.execute(
    { command: "sed -n 1,40p a.md; echo ====; sed -n 1,40p b.md" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(ran.isError, undefined);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const edited = await edit.execute({ path: "/ws/b.md" }, fakeApi(files), {} as never);
  assert.equal(edited.isError, undefined);
});

test("a compound read that also mutates records nothing", async () => {
  const files = new FakeFiles({ "/ws/a.md": "aaa", "/ws/b.md": "bbb" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("aaa")),
    observed,
  );
  await bash.execute({ command: "cat a.md; echo ====; rm b.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const refused = await edit.execute({ path: "/ws/a.md" }, fakeApi(files), {} as never);
  assert.equal(refused.isError, true);
  assert.equal((refused.details as { code?: unknown } | undefined)?.code, FILE_NOT_OBSERVED);
});

test("a shell read reports the same touch the read tool reports", async () => {
  const files = new FakeFiles({ "/ws/docs/notes.md": "hello" });
  const touches: FileTouch[] = [];
  const bash = withShellObservation(
    fakeTool("bash", async () => result("hello")),
    observations(),
    {
      onFileTouched: (sessionId, path) => {
        touches.push({ sessionId, path, tool: "read" });
      },
    },
  );
  await bash.execute({ command: "sed -n '1,40p' docs/notes.md" }, fakeApi(files), {} as never);
  assert.deepEqual(touches, [{ sessionId: "9", path: "/ws/docs/notes.md", tool: "read" }]);
});

test("a shell command the parser cannot vouch for records nothing", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("hello")),
    observed,
  );
  await bash.execute({ command: "cat notes.md | head -1" }, fakeApi(files), {} as never);
  await bash.execute({ command: "grep -n hello notes.md" }, fakeApi(files), {} as never);
  await bash.execute({ command: "cat notes.md && rm notes.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const refused = await edit.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(refused.isError, true);
  assert.equal((refused.details as { code?: unknown } | undefined)?.code, FILE_NOT_OBSERVED);
});

test("a cd-prefixed read records the file it named under the directory", async () => {
  const files = new FakeFiles({ "/ws/packages/x/src/a.ts": "export {};" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("export {};")),
    observed,
  );
  await bash.execute(
    { command: "cd packages/x && sed -n '1,40p' src/a.ts" },
    fakeApi(files),
    {} as never,
  );

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const edited = await edit.execute(
    { path: "/ws/packages/x/src/a.ts" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(edited.isError, undefined);
});

test("a file that changed while the command ran is not recorded", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => {
      files.write("/ws/notes.md", "changed under the reader");
      return result("hello");
    }),
    observed,
  );
  await bash.execute({ command: "cat notes.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const refused = await edit.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(refused.isError, true);
});

test("a refused shell command records nothing", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const observed = observations();
  const bash = withShellObservation(
    fakeTool("bash", async () => result("denied", true)),
    observed,
  );
  await bash.execute({ command: "cat notes.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observed,
  );
  const refused = await edit.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);
  assert.equal(refused.isError, true);
});

test("a path the environment refuses says why instead of asking for a re-read", async () => {
  const base = new FakeFiles();
  const env: ExecutionEnv = {
    ...base.env(),
    canonicalPath: async (path: string) => err(new FileError("permission_denied", "outside", path)),
    absolutePath: async (path: string) => err(new FileError("permission_denied", "outside", path)),
  } as unknown as ExecutionEnv;
  const write = withFileObservation(
    fakeTool("write", async () => result("written")),
    observations(),
  );
  const refused = await write.execute(
    { path: "/tmp/debug.ts", content: "x" },
    { env, conversationId: 9 } as unknown as ToolExecutionApi,
    {} as never,
  );
  assert.equal(refused.isError, true);
  const message = ((refused.details as { error?: string } | undefined) ?? {}).error ?? "";
  assert.match(message, /outside the workspace the file tools may write \(\/ws\)/);
  assert.doesNotMatch(message, /Read the file again/);
});

test("a write may create a file that does not exist, with no read first", async () => {
  const files = new FakeFiles();
  const observed = observations();
  const touches: string[] = [];
  const write = withFileObservation(
    fakeTool("write", async (args) => {
      files.write(String(args.path), String(args.content));
      return result("written");
    }),
    observed,
    {
      onFileTouched: (_sessionId, path) => {
        touches.push(path);
      },
    },
  );
  const created = await write.execute(
    { path: "/ws/new.md", content: "first" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(created.isError, undefined);
  assert.deepEqual(touches, ["/ws/new.md"]);
  // The create left its own observation, so the next write needs no read either.
  const again = await write.execute(
    { path: "/ws/new.md", content: "second" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(again.isError, undefined);
});

test("a write to a file that exists but was never read is still refused", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "hello" });
  const write = withFileObservation(
    fakeTool("write", async () => result("written")),
    observations(),
  );
  const refused = await write.execute(
    { path: "/ws/notes.md", content: "changed" },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refused.isError, true);
  assert.equal((refused.details as { code?: unknown } | undefined)?.code, FILE_NOT_OBSERVED);
});

test("an edit of a file that does not exist still needs a read", async () => {
  const files = new FakeFiles();
  const edit = withFileObservation(
    fakeTool("edit", async () => result("edited")),
    observations(),
  );
  const refused = await edit.execute(
    { path: "/ws/absent.md", edits: [{ oldText: "a", newText: "b" }] },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refused.isError, true);
  assert.equal((refused.details as { code?: unknown } | undefined)?.code, FILE_NOT_OBSERVED);
});

test("a failed edit names the closest line the file actually has", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "line one\nconst value = input.trim();\n" });
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("x")),
    observed,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("Could not find the exact text in notes.md", true)),
    observed,
  );
  const refused = await edit.execute(
    { path: "/ws/notes.md", edits: [{ oldText: "const value = input.trim()", newText: "x" }] },
    fakeApi(files),
    {} as never,
  );
  assert.equal(refused.isError, true);
  const text = (refused.output as { text: string }[])[0]?.text ?? "";
  assert.match(text, /closest line is 2: const value = input\.trim\(\);/);
});

test("an edit failure that is not a text miss is passed through unchanged", async () => {
  const files = new FakeFiles({ "/ws/notes.md": "line one\n" });
  const observed = observations();
  const read = withFileObservation(
    fakeTool("read", async () => result("x")),
    observed,
  );
  await read.execute({ path: "/ws/notes.md" }, fakeApi(files), {} as never);

  const edit = withFileObservation(
    fakeTool("edit", async () => result("the file is locked", true)),
    observed,
  );
  const refused = await edit.execute(
    { path: "/ws/notes.md", edits: [{ oldText: "line one", newText: "x" }] },
    fakeApi(files),
    {} as never,
  );
  assert.deepEqual(refused.output, [{ type: "text", text: "the file is locked" }]);
});
