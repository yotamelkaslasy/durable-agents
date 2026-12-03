import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_WORKSPACE_CONTAINER,
  DEFAULT_WORKSPACE_TITLE,
  DefaultWorkspaceDirectoryError,
  DOCUMENTS_DIRECTORY_ENV,
  HOME_FALLBACK_WARNING,
  resolveDefaultWorkspaceDirectory,
  type NativeCommandRunner,
} from "./default-workspace.js";

const HOME = "/home/reader";

/** A runner that must not be called. */
const unusedRunner: NativeCommandRunner = () => {
  throw new Error("the OS runner must not be called");
};

function assertingRunner(
  expectedCommand: string,
  expectedArgs: readonly string[],
  stdout: string,
): NativeCommandRunner {
  return (command, args) => {
    assert.equal(command, expectedCommand);
    assert.deepEqual([...args], [...expectedArgs]);
    return Promise.resolve({ stdout });
  };
}

test("the workspace override wins and is used verbatim, not joined", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    workspaceOverride: "/srv/project",
    documentsDirectory: "/home/reader/Documents",
    env: { [DOCUMENTS_DIRECTORY_ENV]: "/env/Documents" },
    platform: "linux",
    home: HOME,
    run: unusedRunner,
  });
  assert.deepEqual(result, { path: "/srv/project", source: "workspace-override" });
});

test("the documents override beats the environment and the OS", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    documentsDirectory: "/home/reader/Documents",
    env: { [DOCUMENTS_DIRECTORY_ENV]: "/env/Documents" },
    platform: "linux",
    home: HOME,
    run: unusedRunner,
  });
  assert.deepEqual(result, {
    path: `/home/reader/Documents/${DEFAULT_WORKSPACE_CONTAINER}/${DEFAULT_WORKSPACE_TITLE}`,
    source: "documents-directory",
  });
});

test("the environment override beats the OS lookup", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    env: { [DOCUMENTS_DIRECTORY_ENV]: "/env/Documents" },
    platform: "linux",
    home: HOME,
    run: unusedRunner,
  });
  assert.deepEqual(result, {
    path: `/env/Documents/${DEFAULT_WORKSPACE_CONTAINER}/${DEFAULT_WORKSPACE_TITLE}`,
    source: "environment",
  });
});

test("linux reads xdg-user-dir DOCUMENTS", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    run: assertingRunner("xdg-user-dir", ["DOCUMENTS"], "/home/reader/Documents\n"),
  });
  assert.deepEqual(result, {
    path: `/home/reader/Documents/${DEFAULT_WORKSPACE_CONTAINER}/${DEFAULT_WORKSPACE_TITLE}`,
    source: "system-documents",
  });
});

test("darwin reads the documents folder through osascript", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "darwin",
    home: "/Users/reader",
    run: assertingRunner(
      "osascript",
      ["-e", "POSIX path of (path to documents folder from user domain without folder creation)"],
      "/Users/reader/Documents\n",
    ),
  });
  assert.equal(
    result.path,
    `/Users/reader/Documents/${DEFAULT_WORKSPACE_CONTAINER}/${DEFAULT_WORKSPACE_TITLE}`,
  );
});

test("win32 reads MyDocuments through powershell", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "win32",
    home: "C:\\Users\\reader",
    run: (command, args) => {
      assert.equal(command, "powershell.exe");
      assert.equal(args[0], "-NoLogo");
      return Promise.resolve({ stdout: "C:\\Users\\reader\\Documents\r\n" });
    },
  });
  assert.equal(
    result.path,
    `C:\\Users\\reader\\Documents\\${DEFAULT_WORKSPACE_CONTAINER}\\${DEFAULT_WORKSPACE_TITLE}`,
  );
  assert.equal(result.source, "system-documents");
});

test("a linux Documents result equal to home is unavailable", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    run: assertingRunner("xdg-user-dir", ["DOCUMENTS"], `${HOME}\n`),
  });
  assert.deepEqual(result, { path: HOME, source: "home", warning: HOME_FALLBACK_WARNING });
});

test("a missing helper falls back to home with one warning", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    run: () => Promise.reject(new Error("spawn xdg-user-dir ENOENT")),
  });
  assert.deepEqual(result, { path: HOME, source: "home", warning: HOME_FALLBACK_WARNING });
});

test("empty output and a relative result are unusable Documents directories", async () => {
  const empty = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    run: assertingRunner("xdg-user-dir", ["DOCUMENTS"], "\n"),
  });
  assert.equal(empty.source, "home");

  const relative = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    run: assertingRunner("xdg-user-dir", ["DOCUMENTS"], "Documents\n"),
  });
  assert.equal(relative.source, "home");
  assert.deepEqual(relative, { path: HOME, source: "home", warning: HOME_FALLBACK_WARNING });
});

test("a lookup that misses the deadline falls back to home", async () => {
  // The deadline is an `AbortSignal.timeout` timer, which Node arms unref'd so a hung helper
  // cannot hold the process open. With no other live handle the event loop drains before the
  // abort fires and the pending lookup is cancelled instead of falling back (observed on the
  // supported-floor lane); this ref'd timer holds the loop until the abort settles the lookup.
  const keepAlive = setTimeout(() => {}, 1_000);
  try {
    const result = await resolveDefaultWorkspaceDirectory({
      platform: "linux",
      home: HOME,
      timeoutMs: 10,
      run: (_command, _args, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        }),
    });
    assert.deepEqual(result, { path: HOME, source: "home", warning: HOME_FALLBACK_WARNING });
  } finally {
    clearTimeout(keepAlive);
  }
});

test("an unsupported platform is unavailable, not a spawn attempt", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "aix",
    home: HOME,
    run: unusedRunner,
  });
  assert.equal(result.source, "home");
});

test("explicit overrides must be fully qualified", async () => {
  await assert.rejects(
    () =>
      resolveDefaultWorkspaceDirectory({
        platform: "linux",
        home: HOME,
        workspaceOverride: "relative/project",
        run: unusedRunner,
      }),
    (error: unknown) => error instanceof DefaultWorkspaceDirectoryError,
  );
  await assert.rejects(
    () =>
      resolveDefaultWorkspaceDirectory({
        platform: "linux",
        home: HOME,
        documentsDirectory: "Documents",
        run: unusedRunner,
      }),
    (error: unknown) =>
      error instanceof DefaultWorkspaceDirectoryError &&
      error.message === "Documents directory must be fully qualified: 'Documents'",
  );
  await assert.rejects(
    () =>
      resolveDefaultWorkspaceDirectory({
        platform: "linux",
        home: HOME,
        env: { [DOCUMENTS_DIRECTORY_ENV]: "Documents" },
        run: unusedRunner,
      }),
    (error: unknown) => error instanceof DefaultWorkspaceDirectoryError,
  );
});

test("the home fallback is normalized and carries the constant warning", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: "/home/reader/./",
    run: () => Promise.reject(new Error("missing")),
  });
  assert.deepEqual(result, {
    path: "/home/reader",
    source: "home",
    warning: HOME_FALLBACK_WARNING,
  });
  assert.equal(HOME_FALLBACK_WARNING, HOME_FALLBACK_WARNING.trim());
});

test("a clean Documents spelling is normalized before the join", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    platform: "linux",
    home: HOME,
    documentsDirectory: "/home/reader/./Documents/",
    run: unusedRunner,
  });
  assert.equal(
    result.path,
    `/home/reader/Documents/${DEFAULT_WORKSPACE_CONTAINER}/${DEFAULT_WORKSPACE_TITLE}`,
  );
});

test("empty override strings are ignored and fall through", async () => {
  const result = await resolveDefaultWorkspaceDirectory({
    workspaceOverride: "   ",
    documentsDirectory: "  ",
    env: {},
    platform: "linux",
    home: HOME,
    run: assertingRunner("xdg-user-dir", ["DOCUMENTS"], "/home/reader/Documents\n"),
  });
  assert.equal(result.source, "system-documents");
});
