import assert from "node:assert/strict";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { compileInstructions } from "./index.js";
import {
  cleanupDirs,
  instructionInput,
  tempDir,
  testConfig,
  userGlobalRoot,
  writeFiles,
} from "./testing.js";

const dirs: string[] = [];
after(async () => cleanupDirs(dirs));

test("discovers user-global roots first, then the root-to-cwd chain, base candidates before local overlays", async () => {
  const workspace = await tempDir(dirs);
  const dataRoot = await tempDir(dirs);
  const agentsRoot = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(dataRoot, { "AGENTS.md": "data global" });
  await writeFiles(agentsRoot, { "AGENTS.md": "agents global" });
  await writeFiles(workspace, {
    "AGENTS.md": "root base",
    "CLAUDE.md": "root claude",
    "AGENTS.local.md": "root local",
    "pkg/AGENTS.md": "pkg base",
    "pkg/CLAUDE.local.md": "pkg local",
    "pkg/deep/CLAUDE.md": "deep claude",
  });

  const compilation = await compileInstructions(
    instructionInput({
      cwd: join(workspace, "pkg", "deep"),
      workspaceRoot: workspace,
      userGlobalRoots: [
        userGlobalRoot(dataRoot, "~/.durable-agents"),
        userGlobalRoot(agentsRoot, "~/.agents"),
      ],
    }),
  );

  assert.ok(compilation);
  assert.equal(compilation.projectRoot, workspace);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    [
      "~/.durable-agents/AGENTS.md",
      "~/.agents/AGENTS.md",
      "AGENTS.md",
      "CLAUDE.md",
      "AGENTS.local.md",
      "pkg/AGENTS.md",
      "pkg/CLAUDE.local.md",
      "pkg/deep/CLAUDE.md",
    ],
  );
  assert.equal(new Set(compilation.files.map((file) => file.scope)).size, compilation.files.length);
  assert.deepEqual(compilation.rendered.omitted, []);
  assert.deepEqual(compilation.rendered.truncated, []);
  assert.deepEqual(
    compilation.rendered.represented.map((file) => file.displayPath),
    compilation.files.map((file) => file.displayPath),
  );
  assert.equal(
    compilation.observed.every(
      (file) =>
        file.digest.length === 40 &&
        file.trimmedDigest.length === 40 &&
        file.size === Buffer.byteLength(file.content, "utf8"),
    ),
    true,
  );
});

test("dedupes trimmed-identical content within one candidate group, earliest wins", async () => {
  const workspace = await tempDir(dirs);
  const dataRoot = await tempDir(dirs);
  const agentsRoot = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(dataRoot, { "AGENTS.md": "shared rule\n" });
  await writeFiles(agentsRoot, { "AGENTS.md": "  shared rule  \n" });
  await writeFiles(workspace, {
    "AGENTS.md": "repo rule\n",
    "CLAUDE.md": "  repo rule  ",
    "AGENTS.local.md": "repo rule",
  });

  const compilation = await compileInstructions(
    instructionInput({
      cwd: workspace,
      workspaceRoot: workspace,
      userGlobalRoots: [
        userGlobalRoot(dataRoot, "~/.durable-agents"),
        userGlobalRoot(agentsRoot, "~/.agents"),
      ],
    }),
  );

  assert.ok(compilation);
  // The two user-global roots share one group; base candidates and overlays share the cwd group.
  // Identical content in different groups never collapses.
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["~/.durable-agents/AGENTS.md", "AGENTS.md"],
  );
  assert.equal(compilation.observed.length, 5);
});

test("a file exactly at maxSourceBytes loads; a larger one is ignored without reading", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, {
    "AGENTS.md": "0123456789",
    "CLAUDE.md": "0123456789x",
  });
  const compilation = await compileInstructions(
    instructionInput({
      cwd: workspace,
      workspaceRoot: workspace,
      config: testConfig({ maxSourceBytes: 10 }),
    }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["AGENTS.md"],
  );
});

test("a disabled source cap disables loading entirely", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, { "AGENTS.md": "rule" });
  for (const maxSourceBytes of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(
      await compileInstructions(
        instructionInput({
          cwd: workspace,
          workspaceRoot: workspace,
          config: testConfig({ maxSourceBytes }),
        }),
      ),
      undefined,
    );
  }
});

test("a disabled byte budget disables loading entirely", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, { "AGENTS.md": "rule" });
  for (const maxBytes of [0, -1, Number.NaN]) {
    assert.equal(
      await compileInstructions(
        instructionInput({
          cwd: workspace,
          workspaceRoot: workspace,
          config: testConfig({ maxBytes }),
        }),
      ),
      undefined,
    );
  }
});

test("project-root discovery is clamped at the workspace root and never selects an ancestor", async () => {
  const outer = await tempDir(dirs);
  const workspace = join(outer, "workspace");
  const cwd = join(workspace, "session");
  await mkdir(cwd, { recursive: true });
  await mkdir(join(outer, ".git"), { recursive: true });
  await writeFiles(outer, { "AGENTS.md": "outer rule" });
  await writeFiles(workspace, { "AGENTS.md": "workspace rule" });
  await writeFiles(cwd, { "AGENTS.md": "session rule" });

  const compilation = await compileInstructions(
    instructionInput({ cwd, workspaceRoot: workspace }),
  );
  assert.ok(compilation);
  assert.equal(compilation.projectRoot, cwd);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["AGENTS.md"],
  );
  assert.equal(compilation.files[0]?.content, "session rule");
});

test("a project-root marker selects the nearest directory at or below the workspace root", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await mkdir(join(workspace, "pkg", "deep"), { recursive: true });
  await writeFiles(workspace, {
    "AGENTS.md": "workspace rule",
    "pkg/AGENTS.md": "pkg rule",
    "pkg/deep/AGENTS.md": "deep rule",
  });
  const compilation = await compileInstructions(
    instructionInput({ cwd: join(workspace, "pkg", "deep"), workspaceRoot: workspace }),
  );
  assert.ok(compilation);
  assert.equal(compilation.projectRoot, workspace);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["AGENTS.md", "pkg/AGENTS.md", "pkg/deep/AGENTS.md"],
  );
});

test("a marker file (not only a directory) marks the project root", async () => {
  const workspace = await tempDir(dirs);
  await writeFile(join(workspace, ".git"), "gitdir: elsewhere");
  const cwd = join(workspace, "session");
  await mkdir(cwd, { recursive: true });
  await writeFiles(cwd, { "AGENTS.md": "session rule" });
  const compilation = await compileInstructions(
    instructionInput({ cwd, workspaceRoot: workspace }),
  );
  assert.ok(compilation);
  assert.equal(compilation.projectRoot, workspace);
});

test("a cwd outside the workspace root fails loudly", async () => {
  const workspace = await tempDir(dirs);
  const outside = await tempDir(dirs);
  await mkdir(join(outside, "session"), { recursive: true });
  await assert.rejects(
    compileInstructions(
      instructionInput({ cwd: join(outside, "session"), workspaceRoot: workspace }),
    ),
    /outside the workspace root/,
  );
});

test("a marker probe failure is loud instead of selecting an ancestor project", async () => {
  const workspace = await tempDir(dirs);
  await symlink("loop", join(workspace, "loop"));
  await assert.rejects(
    compileInstructions(
      instructionInput({
        cwd: workspace,
        workspaceRoot: workspace,
        config: testConfig({ projectRootMarkers: ["loop"] }),
      }),
    ),
    /failed to check project root marker/,
  );
});

test("project instruction files must resolve inside the workspace root (symlinks are confined)", async () => {
  const workspace = await tempDir(dirs);
  const outside = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(outside, { "evil.md": "evil rule" });
  await symlink(join(outside, "evil.md"), join(workspace, "AGENTS.md"));
  assert.equal(
    await compileInstructions(instructionInput({ cwd: workspace, workspaceRoot: workspace })),
    undefined,
  );

  // A symlink whose target is inside the jail loads like a regular file.
  await writeFiles(workspace, { "real.md": "real rule" });
  await symlink(join(workspace, "real.md"), join(workspace, "CLAUDE.md"));
  const compilation = await compileInstructions(
    instructionInput({ cwd: workspace, workspaceRoot: workspace }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["CLAUDE.md"],
  );

  // A cwd that resolves outside the jail through a symlinked path is loud, not silently clamped.
  const nested = await tempDir(dirs);
  const workspace2 = await tempDir(dirs);
  await mkdir(join(workspace2, ".git"), { recursive: true });
  await writeFiles(nested, { "AGENTS.md": "outside nested rule" });
  await symlink(nested, join(workspace2, "pkg"));
  await assert.rejects(
    compileInstructions(
      instructionInput({ cwd: join(workspace2, "pkg"), workspaceRoot: workspace2 }),
    ),
    /resolves outside the workspace root/,
  );
});

test("a broken symlink or a directory named like a candidate is absent", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await mkdir(join(workspace, "AGENTS.md"), { recursive: true });
  await symlink(join(workspace, "missing.md"), join(workspace, "CLAUDE.md"));
  assert.equal(
    await compileInstructions(instructionInput({ cwd: workspace, workspaceRoot: workspace })),
    undefined,
  );
});

test("absolute-path duplicates are removed preserving the first occurrence", async () => {
  const workspace = await tempDir(dirs);
  const shared = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(shared, { "AGENTS.md": "one rule" });
  const compilation = await compileInstructions(
    instructionInput({
      cwd: workspace,
      workspaceRoot: workspace,
      userGlobalRoots: [
        userGlobalRoot(shared, "~/.durable-agents"),
        userGlobalRoot(shared, "~/.agents"),
      ],
    }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["~/.durable-agents/AGENTS.md"],
  );
});

test("user-global display labels normalize trailing separators in the display path", async () => {
  const workspace = await tempDir(dirs);
  const dataRoot = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(dataRoot, { "AGENTS.md": "global rule" });
  const compilation = await compileInstructions(
    instructionInput({
      cwd: workspace,
      workspaceRoot: workspace,
      userGlobalRoots: [userGlobalRoot(dataRoot, "~/.durable-agents/")],
    }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["~/.durable-agents/AGENTS.md"],
  );
});

test("a missing user-global root is absent, not an error", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, { "AGENTS.md": "project rule" });
  const compilation = await compileInstructions(
    instructionInput({
      cwd: workspace,
      workspaceRoot: workspace,
      userGlobalRoots: [userGlobalRoot(join(workspace, "missing-root"), "~/.durable-agents")],
    }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["AGENTS.md"],
  );
});

test("a project path that impersonates a user-global label renders escaped", async () => {
  const workspace = await tempDir(dirs);
  const globalRoot = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, { "agents/AGENTS.md": "project agents rule" });
  const compilation = await compileInstructions(
    instructionInput({
      cwd: join(workspace, "agents"),
      workspaceRoot: workspace,
      userGlobalRoots: [userGlobalRoot(globalRoot, "agents")],
    }),
  );
  assert.ok(compilation);
  assert.deepEqual(
    compilation.files.map((file) => file.displayPath),
    ["./agents/AGENTS.md"],
  );
});

test("no instruction candidates at all compiles to undefined", async () => {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  assert.equal(
    await compileInstructions(instructionInput({ cwd: workspace, workspaceRoot: workspace })),
    undefined,
  );
});
