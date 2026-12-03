import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { createTempWorkspace, writeSource } from "./fixtures/harness.js";
import {
  canonicalizeWorkspace,
  childEnv,
  readHostSource,
  resolveExecutable,
  scrubbedParentEnv,
} from "./host.js";

const cleanups: Array<() => Promise<void>> = [];

after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

/** A fresh temp root + empty `ws` workspace, cleaned up after the file finishes. */
async function tempWorkspace(prefix: string) {
  const temp = await createTempWorkspace(prefix);
  cleanups.push(() => temp.cleanup());
  return temp;
}

/** Read a workspace-relative or absolute source with default bounds. */
async function read(workspace: string, filePath: string, maxDocumentBytes = 1_000_000) {
  return await readHostSource(filePath, await canonicalizeWorkspace(workspace), maxDocumentBytes);
}

describe("canonicalizeWorkspace", () => {
  it("returns the realpath of a directory plus its file URI", async () => {
    const { workspace } = await tempWorkspace("lsp-host-ws-");
    const canonical = await canonicalizeWorkspace(workspace);
    assert.equal(canonical.canonicalPath, workspace);
    assert.equal(canonical.key, workspace);
    assert.equal(canonical.fileUrl, pathToFileURL(workspace).href);
  });

  it("resolves a symlinked workspace to its target so aliases share identity", async () => {
    const { root, workspace } = await tempWorkspace("lsp-host-link-");
    const link = join(root, "ws-link");
    await symlink(workspace, link);
    assert.equal((await canonicalizeWorkspace(link)).canonicalPath, workspace);
  });

  it("rejects a missing workspace", async () => {
    const { root } = await tempWorkspace("lsp-host-missing-");
    await assert.rejects(canonicalizeWorkspace(join(root, "nope")), /cannot be resolved/);
  });

  it("rejects a non-directory workspace", async () => {
    const { root } = await tempWorkspace("lsp-host-file-");
    const file = join(root, "file.txt");
    await writeFile(file, "x");
    await assert.rejects(canonicalizeWorkspace(file), /not a directory/);
  });

  it("honors a pre-aborted signal before filesystem work", async () => {
    const { workspace } = await tempWorkspace("lsp-host-abort-");
    const controller = new AbortController();
    controller.abort(new Error("workspace lookup cancelled"));
    await assert.rejects(
      canonicalizeWorkspace(workspace, controller.signal),
      /workspace lookup cancelled/,
    );
  });
});

describe("readHostSource", () => {
  it("reads a relative path against the workspace", async () => {
    const { workspace } = await tempWorkspace("lsp-host-rel-");
    await writeSource(workspace, "a.ts", "const x = 1\n");
    const source = await read(workspace, "a.ts");
    assert.equal(source.fileUrl, pathToFileURL(join(workspace, "a.ts")).href);
    assert.equal(source.text, "const x = 1\n");
  });

  it("reads an absolute path inside the workspace", async () => {
    const { workspace } = await tempWorkspace("lsp-host-abs-");
    const absolute = await writeSource(workspace, "b.ts", "b");
    assert.equal((await read(workspace, absolute)).fileUrl, pathToFileURL(absolute).href);
  });

  it("accepts a source reached through a symlink that stays inside the workspace", async () => {
    const { workspace } = await tempWorkspace("lsp-host-symin-");
    await mkdir(join(workspace, "real"));
    const real = await writeSource(workspace, join("real", "c.ts"), "c");
    await symlink(join(workspace, "real"), join(workspace, "linked"));
    const source = await read(workspace, "linked/c.ts");
    assert.equal(source.fileUrl, pathToFileURL(await realpath(real)).href);
  });

  it("rejects a source whose canonical path escapes the workspace via symlink", async () => {
    const { root, workspace } = await tempWorkspace("lsp-host-escape-");
    const outside = join(root, "outside.ts");
    await writeFile(outside, "secret");
    await symlink(outside, join(workspace, "escape.ts"));
    await assert.rejects(read(workspace, "escape.ts"), /outside the workspace/);
  });

  it("rejects an absolute source outside the workspace", async () => {
    const { root, workspace } = await tempWorkspace("lsp-host-outside-");
    const outside = join(root, "out.ts");
    await writeFile(outside, "x");
    await assert.rejects(read(workspace, outside), /outside the workspace/);
  });

  it("rejects a missing source", async () => {
    const { workspace } = await tempWorkspace("lsp-host-nosrc-");
    await assert.rejects(read(workspace, "nope.ts"), /cannot be resolved/);
  });

  it("rejects a non-regular source (directory)", async () => {
    const { workspace } = await tempWorkspace("lsp-host-dir-");
    await mkdir(join(workspace, "dir"));
    await assert.rejects(read(workspace, "dir"), /not a regular file/);
  });

  it("treats the workspace root itself as inside, then rejects it as non-regular", async () => {
    const { workspace } = await tempWorkspace("lsp-host-root-");
    await assert.rejects(read(workspace, "."), /not a regular file/);
  });

  it(
    "rejects a FIFO with no writer without blocking in open",
    { skip: process.platform === "win32" },
    async () => {
      const { workspace } = await tempWorkspace("lsp-host-fifo-");
      execFileSync("mkfifo", [join(workspace, "pipe.ts")]);
      await assert.rejects(read(workspace, "pipe.ts"), /not a regular file/);
    },
  );

  it("honors a pre-aborted source read before filesystem work", async () => {
    const { workspace } = await tempWorkspace("lsp-host-preabort-");
    const controller = new AbortController();
    controller.abort(new Error("source read cancelled"));
    const canonical = await canonicalizeWorkspace(workspace);
    await assert.rejects(
      readHostSource("missing.ts", canonical, 1_000_000, controller.signal),
      /source read cancelled/,
    );
  });

  it("rejects an oversized source and reports the observed lower bound", async () => {
    const { workspace } = await tempWorkspace("lsp-host-big-");
    await writeSource(workspace, "big.ts", "x".repeat(100));
    await assert.rejects(read(workspace, "big.ts", 10), {
      message: 'source "big.ts" exceeds the 10-byte limit; reading stopped after 100 bytes',
    });
  });

  it("counts the complete UTF-8 byte length at the configured boundary", async () => {
    const { workspace } = await tempWorkspace("lsp-host-multibyte-");
    await writeSource(workspace, "multibyte.ts", "€abc");
    assert.equal((await read(workspace, "multibyte.ts", 6)).text, "€abc");
    await assert.rejects(read(workspace, "multibyte.ts", 5), /5-byte limit/);
  });

  it("rejects a non-UTF-8 source", async () => {
    const { workspace } = await tempWorkspace("lsp-host-binary-");
    await writeFile(join(workspace, "bin.ts"), Buffer.from([0xff, 0xfe, 0x00]));
    await assert.rejects(read(workspace, "bin.ts"), /not valid UTF-8/);
  });

  it("keeps a valid U+FFFD replacement character in otherwise-valid UTF-8", async () => {
    const { workspace } = await tempWorkspace("lsp-host-replacement-");
    await writeSource(workspace, "repl.ts", 'const s = "\uFFFD"\n');
    assert.equal((await read(workspace, "repl.ts")).text, 'const s = "\uFFFD"\n');
  });
});

describe("environment scrub", () => {
  it("drops credential-shaped and harness-namespaced names while preserving PATH", () => {
    const saved: Record<string, string | undefined> = {};
    const names = [
      "LSP_TEST_API_KEY",
      "LSP_TEST_PASSWORD",
      "LSP_TEST_SECRET",
      "LSP_TEST_TOKEN",
      "DURABLE_AGENTS_TEST_FACT",
    ];
    for (const name of names) {
      saved[name] = process.env[name];
      process.env[name] = "sensitive";
    }
    try {
      const env = scrubbedParentEnv();
      for (const name of names) assert.equal(env[name], undefined);
      assert.equal(env.PATH, process.env.PATH);
    } finally {
      for (const name of names) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  });

  it("drops the host runtime's watch-reporting switch, which is not a language-server fact", () => {
    // The dev runner exports WATCH_REPORT_DEPENDENCIES; a server that forks a worker with an IPC
    // channel would then send watch frames the server's own client cannot decode.
    const saved = process.env.WATCH_REPORT_DEPENDENCIES;
    process.env.WATCH_REPORT_DEPENDENCIES = "1";
    try {
      assert.equal(scrubbedParentEnv().WATCH_REPORT_DEPENDENCIES, undefined);
      assert.equal(childEnv({ WATCH_REPORT_DEPENDENCIES: "1" }).WATCH_REPORT_DEPENDENCIES, "1");
    } finally {
      if (saved === undefined) delete process.env.WATCH_REPORT_DEPENDENCIES;
      else process.env.WATCH_REPORT_DEPENDENCIES = saved;
    }
  });

  it("merges explicit config entries after the scrub so a deliberate entry survives", () => {
    const env = childEnv({ LSP_TEST_API_KEY: "explicit" });
    assert.equal(env.LSP_TEST_API_KEY, "explicit");
  });
});

describe("resolveExecutable", () => {
  it("accepts an absolute executable path", async () => {
    assert.equal(await resolveExecutable(process.execPath), process.execPath);
  });

  it("rejects an absolute path that does not exist", async () => {
    await assert.rejects(
      resolveExecutable("/definitely/not/a/real/binary/xyz"),
      /is not an executable file/,
    );
  });

  it(
    "rejects an absolute path that is a plain file",
    { skip: process.platform === "win32" },
    async () => {
      const { root } = await tempWorkspace("lsp-host-notexe-");
      const notExecutable = join(root, "not-exe.txt");
      await writeFile(notExecutable, "plain text");
      await assert.rejects(resolveExecutable(notExecutable), /is not an executable file/);
    },
  );

  it("rejects an absolute path that is a directory", async () => {
    const { workspace } = await tempWorkspace("lsp-host-exedir-");
    await assert.rejects(resolveExecutable(workspace), /is not an executable file/);
  });

  it("rejects a bare name that is not on PATH", async () => {
    await assert.rejects(
      resolveExecutable("definitely-not-a-real-lsp-binary-xyz"),
      /was not found on PATH/,
    );
  });

  it("skips empty PATH segments and fails when the command is absent", async () => {
    const { root } = await tempWorkspace("lsp-host-emptypath-");
    const env = {
      PATH: `${process.platform === "win32" ? ";" : ":"}${process.platform === "win32" ? ";" : ":"}${join(root, "empty")}`,
    };
    await assert.rejects(resolveExecutable("fake-lsp", env), /was not found on PATH/);
  });

  it(
    "resolves a bare name on a custom PATH from the scrubbed environment",
    { skip: process.platform === "win32" },
    async () => {
      const { root } = await tempWorkspace("lsp-host-path-");
      const bin = join(root, "bin");
      await mkdir(bin);
      const executable = join(bin, "fake-lsp");
      await writeFile(executable, "#!/bin/sh\nexit 0\n");
      await chmod(executable, 0o755);
      assert.equal(await resolveExecutable("fake-lsp", { PATH: bin }), executable);
    },
  );

  it("rejects a relative command containing a separator", async () => {
    await assert.rejects(resolveExecutable("./bin/fake-lsp"), /is a relative path/);
    await assert.rejects(resolveExecutable("bin/fake-lsp"), /is a relative path/);
  });

  it("rejects an empty command", async () => {
    await assert.rejects(resolveExecutable(""), /must be non-empty/);
  });

  it("honors an aborted lookup", async () => {
    const controller = new AbortController();
    controller.abort(new Error("lookup cancelled"));
    await assert.rejects(resolveExecutable("fake-lsp", {}, controller.signal), /lookup cancelled/);
  });
});
