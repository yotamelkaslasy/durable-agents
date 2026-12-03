import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AGENT_DEFINITION_CONTENT_MAX_BYTES } from "./definition.js";
import { agentRoots, discoverAgents, type AgentRoot } from "./discovery.js";

/**
 * The filesystem discovery: one level under the two roots, rank-first dedupe, symlink
 * confinement, and a malformed file that warns and skips instead of failing the pass.
 */

const dirs: string[] = [];

after(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function content(
  id: string,
  options: {
    description?: string;
    body?: string;
    model?: string;
    toolPolicy?: string;
    flags?: string;
  } = {},
): string {
  return (
    "---\nid: " +
    id +
    "\ndescription: " +
    (options.description ?? "Review it.") +
    (options.model === undefined ? "" : "\nmodel: " + options.model) +
    (options.toolPolicy === undefined ? "" : "\ntool-policy: " + options.toolPolicy) +
    (options.flags === undefined ? "" : "\n" + options.flags) +
    "\n---\n" +
    (options.body ?? "Body\n")
  );
}

async function definition(
  rootDir: string,
  entry: string,
  id: string,
  options: {
    description?: string;
    body?: string;
    model?: string;
    toolPolicy?: string;
    flags?: string;
  } = {},
): Promise<string> {
  const dir = join(rootDir, entry);
  await mkdir(dir, { recursive: true });
  const file = join(dir, "agent.md");
  await writeFile(file, content(id, options));
  return file;
}

function root(source: AgentRoot["source"], rank: number, path: string): AgentRoot {
  return { source, rank, path };
}

function collectWarnings(): {
  readonly warnings: string[];
  readonly onWarning: (message: string) => void;
} {
  const warnings: string[] = [];
  return {
    warnings,
    onWarning: (message: string): void => {
      warnings.push(message);
    },
  };
}

test("agentRoots orders the project root, then the user root", () => {
  assert.deepEqual(
    agentRoots({ cwd: "/workspace", userAgentsHome: "/home/user/.agents" }).map((entry) => [
      entry.source,
      entry.rank,
      entry.path,
    ]),
    [
      ["project", 100, join("/workspace", ".agents", "agents")],
      ["user", 200, join("/home/user/.agents", "agents")],
    ],
  );
  const userOnly = agentRoots({});
  assert.deepEqual(
    userOnly.map((entry) => entry.source),
    ["user"],
  );
  assert.equal(userOnly[0]?.path, join(homedir(), ".agents", "agents"));
});

test("discovers one level of definition directories, sorted by id", async () => {
  const dir = await tempDir("da-agents-discovery-");
  const agentsRoot = join(dir, "project", ".agents", "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "zeta", "zeta");
  await definition(agentsRoot, "alpha", "alpha");
  await writeFile(join(agentsRoot, "notes.md"), "not a definition");
  await mkdir(join(agentsRoot, "empty-dir"), { recursive: true });
  await mkdir(join(agentsRoot, "nested", "child"), { recursive: true });
  await writeFile(join(agentsRoot, "nested", "child", "agent.md"), content("nested"));
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.agents.map((agent) => agent.id),
    ["alpha", "zeta"],
  );
  assert.equal(result.agents[0]?.source, "project");
  assert.equal(result.agents[0]?.description, "Review it.");
  assert.deepEqual(sink.warnings, []);
});

test("the project root wins a duplicate id and warns", async () => {
  const dir = await tempDir("da-agents-rank-");
  const projectRoot = join(dir, "project-agents");
  const userRoot = join(dir, "user-agents");
  await mkdir(projectRoot, { recursive: true });
  await mkdir(userRoot, { recursive: true });
  const projectFile = await definition(projectRoot, "dup", "dup", {
    description: "Project copy",
  });
  await definition(userRoot, "dup", "dup", { description: "User copy" });
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, projectRoot), root("user", 200, userRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.agents.length, 1);
  assert.equal(result.agents[0]?.source, "project");
  assert.equal(result.agents[0]?.description, "Project copy");
  assert.equal(result.agents[0]?.path, projectFile);
  assert.deepEqual(sink.warnings, [
    'agent definition "dup" from user ignored because a higher-priority definition already exists',
  ]);
});

test("missing roots are a confirmed empty catalog, not a failure", async () => {
  const dir = await tempDir("da-agents-missing-");
  const sink = collectWarnings();
  const result = await discoverAgents({
    roots: [root("project", 100, join(dir, "absent"))],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.agents, []);
  assert.deepEqual(sink.warnings, []);
});

test("a root path that is a file is empty, not incomplete", async () => {
  const dir = await tempDir("da-agents-file-root-");
  const filePath = join(dir, "root-is-a-file");
  await writeFile(filePath, "x");
  const result = await discoverAgents({ roots: [root("project", 100, filePath)] });
  assert.equal(result.complete, true);
  assert.deepEqual(result.agents, []);
});

test("an unreadable root is incomplete and still returns the other roots' definitions", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("permission-denied fixture cannot run as root");
    return;
  }
  const dir = await tempDir("da-agents-incomplete-");
  const brokenRoot = join(dir, "broken-agents");
  const healthyRoot = join(dir, "healthy-agents");
  await mkdir(brokenRoot, { recursive: true });
  await mkdir(healthyRoot, { recursive: true });
  await definition(healthyRoot, "healthy", "healthy");
  await chmod(brokenRoot, 0o000);
  try {
    const result = await discoverAgents({
      roots: [root("project", 100, brokenRoot), root("user", 200, healthyRoot)],
    });
    assert.equal(result.complete, false);
    assert.deepEqual(
      result.agents.map((agent) => agent.id),
      ["healthy"],
    );
  } finally {
    await chmod(brokenRoot, 0o755);
  }
});

test("a symlink escaping its agents root is skipped with a warning", async () => {
  const dir = await tempDir("da-agents-escape-");
  const agentsRoot = join(dir, "agents");
  const outside = join(dir, "outside");
  await mkdir(agentsRoot, { recursive: true });
  await definition(outside, "evil", "evil");
  await symlink(join(outside, "evil"), join(agentsRoot, "evil"), "dir");
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(result.agents, []);
  assert.equal(sink.warnings.length, 1);
  assert.ok(sink.warnings[0]?.includes("resolves outside its agents root"));
});

test("a symlinked definition-directory file that escapes is skipped", async () => {
  const dir = await tempDir("da-agents-file-link-");
  const agentsRoot = join(dir, "agents");
  await mkdir(join(agentsRoot, "reviewer"), { recursive: true });
  const outside = join(dir, "outside-agent.md");
  await writeFile(outside, content("reviewer"));
  await symlink(outside, join(agentsRoot, "reviewer", "agent.md"));
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.deepEqual(result.agents, []);
  assert.ok(sink.warnings.some((warning) => warning.includes("resolves outside its agents root")));
});

test("a broken directory symlink is skipped without failing the root", async () => {
  const dir = await tempDir("da-agents-broken-link-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "good", "good");
  await symlink(join(agentsRoot, "missing-target"), join(agentsRoot, "broken"), "dir");

  const result = await discoverAgents({ roots: [root("project", 100, agentsRoot)] });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.agents.map((agent) => agent.id),
    ["good"],
  );
});

test("a malformed definition warns and never fails discovery", async () => {
  const dir = await tempDir("da-agents-malformed-");
  const agentsRoot = join(dir, "agents");
  await mkdir(join(agentsRoot, "bad-yaml"), { recursive: true });
  await writeFile(join(agentsRoot, "bad-yaml", "agent.md"), "---\nid: [\n---\nBody");
  await definition(agentsRoot, "bad-id", "Bad_Id");
  await definition(agentsRoot, "good", "good");
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.agents.map((agent) => agent.id),
    ["good"],
  );
  assert.equal(sink.warnings.length, 2);
  assert.ok(sink.warnings.some((warning) => warning.includes("invalid YAML frontmatter")));
  assert.ok(sink.warnings.some((warning) => warning.includes('invalid agent id "Bad_Id"')));
});

test("the directory name must equal the frontmatter id", async () => {
  const dir = await tempDir("da-agents-mismatch-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "alpha", "beta");
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.deepEqual(result.agents, []);
  assert.equal(
    sink.warnings[0],
    "agent definition " +
      join(agentsRoot, "alpha", "agent.md") +
      ' ignored: directory "alpha" does not match id "beta"',
  );
});

test("enabled false and a non-internal connection-type warn and skip", async () => {
  const dir = await tempDir("da-agents-skip-");
  const agentsRoot = join(dir, "agents");
  await mkdir(join(agentsRoot, "disabled"), { recursive: true });
  await writeFile(
    join(agentsRoot, "disabled", "agent.md"),
    "---\nid: disabled\ndescription: Review it.\nenabled: false\n---\nBody",
  );
  await mkdir(join(agentsRoot, "external"), { recursive: true });
  await writeFile(
    join(agentsRoot, "external", "agent.md"),
    "---\nid: external\ndescription: Review it.\nconnection-type: stdio\n---\nBody",
  );
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.deepEqual(result.agents, []);
  assert.equal(sink.warnings.length, 2);
  assert.ok(sink.warnings.some((warning) => warning.includes("enabled is false")));
  assert.ok(
    sink.warnings.some((warning) => warning.includes('unsupported connection-type "stdio"')),
  );
});

test("a definition over the body cap warns and is skipped", async () => {
  const dir = await tempDir("da-agents-cap-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "large", "large", {
    body: "x".repeat(AGENT_DEFINITION_CONTENT_MAX_BYTES + 1),
  });
  await definition(agentsRoot, "small", "small");
  const sink = collectWarnings();

  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.deepEqual(
    result.agents.map((agent) => agent.id),
    ["small"],
  );
  assert.ok(sink.warnings.some((warning) => warning.includes("over the 32768-byte cap")));
});

test("a summary carries the declared model and leaves it absent otherwise", async () => {
  const dir = await tempDir("da-agents-model-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "assigned", "assigned", { model: "vendor/model-name" });
  await definition(agentsRoot, "inherited", "inherited");

  const result = await discoverAgents({ roots: [root("project", 100, agentsRoot)] });
  const assigned = result.agents.find((agent) => agent.id === "assigned");
  const inherited = result.agents.find((agent) => agent.id === "inherited");
  assert.equal(assigned?.model, "vendor/model-name");
  assert.equal(Object.hasOwn(inherited ?? {}, "model"), false);
});

test("a summary carries the declared tool policy and leaves it absent otherwise", async () => {
  const dir = await tempDir("da-agents-tool-policy-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  await definition(agentsRoot, "declared", "declared", { toolPolicy: "orchestrator" });
  await definition(agentsRoot, "plain", "plain");

  const result = await discoverAgents({ roots: [root("project", 100, agentsRoot)] });
  const declared = result.agents.find((agent) => agent.id === "declared");
  const plain = result.agents.find((agent) => agent.id === "plain");
  assert.equal(declared?.toolPolicy, "orchestrator");
  assert.equal(Object.hasOwn(plain ?? {}, "toolPolicy"), false);
});

test("discovery caches independent true flags and omits absent or false flags", async () => {
  const dir = await tempDir("da-agents-flags-");
  const agentsRoot = join(dir, "agents");
  await definition(agentsRoot, "both", "both", {
    flags: "omit-instructions: true\nagent-instructions: true",
  });
  await definition(agentsRoot, "neither", "neither", {
    flags: "omit-instructions: false\nagent-instructions: false",
  });
  const cache = new Map();
  const roots = [root("project", 100, agentsRoot)];
  const first = await discoverAgents({ roots, frontmatterCache: cache });
  const both = first.agents.find((agent) => agent.id === "both");
  const neither = first.agents.find((agent) => agent.id === "neither");
  assert.equal(both?.omitInstructions, true);
  assert.equal(both?.agentInstructions, true);
  assert.equal(Object.hasOwn(neither ?? {}, "omitInstructions"), false);
  assert.equal(Object.hasOwn(neither ?? {}, "agentInstructions"), false);
  const repeated = await discoverAgents({ roots, frontmatterCache: cache });
  assert.equal(repeated.agents.find((agent) => agent.id === "both")?.omitInstructions, true);
});

test("each malformed policy flag warns with its path and field, then skips", async () => {
  const dir = await tempDir("da-agents-invalid-flags-");
  const agentsRoot = join(dir, "agents");
  for (const field of ["omit-instructions", "agent-instructions"]) {
    await definition(agentsRoot, field, field, { flags: `${field}: 'true'` });
  }
  const sink = collectWarnings();
  const result = await discoverAgents({
    roots: [root("project", 100, agentsRoot)],
    onWarning: sink.onWarning,
  });
  assert.deepEqual(result.agents, []);
  for (const field of ["omit-instructions", "agent-instructions"]) {
    assert.ok(
      sink.warnings.some(
        (warning) =>
          warning.includes(join(agentsRoot, field, "agent.md")) &&
          warning.includes(`field "${field}"`),
      ),
    );
  }
});

test("a changed cached summary reflects flags independently", async () => {
  const dir = await tempDir("da-agents-flags-cache-");
  const agentsRoot = join(dir, "agents");
  const file = await definition(agentsRoot, "cached", "cached", {
    flags: "omit-instructions: true\nagent-instructions: false",
  });
  const frontmatterCache = new Map();
  const roots = [root("project", 100, agentsRoot)];
  const first = await discoverAgents({ roots, frontmatterCache });
  assert.equal(first.agents[0]?.omitInstructions, true);
  assert.equal(first.agents[0]?.agentInstructions, undefined);
  await writeFile(
    file,
    content("cached", {
      flags: "omit-instructions: false\nagent-instructions: true",
      description: "Changed flags and file size",
    }),
  );
  const second = await discoverAgents({ roots, frontmatterCache });
  assert.equal(second.agents[0]?.omitInstructions, undefined);
  assert.equal(second.agents[0]?.agentInstructions, true);
});

test("the frontmatter cache sees a changed file on the next discovery", async () => {
  const dir = await tempDir("da-agents-cache-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  const file = await definition(agentsRoot, "cached", "cached", { description: "Before" });
  const frontmatterCache = new Map();
  const roots = [root("project", 100, agentsRoot)];

  const first = await discoverAgents({ roots, frontmatterCache });
  assert.equal(first.agents[0]?.description, "Before");
  assert.equal(frontmatterCache.size, 1);

  await writeFile(file, content("cached", { description: "After the edit" }));
  const second = await discoverAgents({ roots, frontmatterCache });
  assert.equal(second.agents[0]?.description, "After the edit");
});

test("a cached summary reflects a changed model on the next discovery", async () => {
  const dir = await tempDir("da-agents-model-cache-");
  const agentsRoot = join(dir, "agents");
  await mkdir(agentsRoot, { recursive: true });
  const file = await definition(agentsRoot, "cached", "cached", { model: "vendor/first" });
  const frontmatterCache = new Map();
  const roots = [root("project", 100, agentsRoot)];

  const first = await discoverAgents({ roots, frontmatterCache });
  assert.equal(first.agents[0]?.model, "vendor/first");

  await writeFile(file, content("cached", { model: "vendor/second" }));
  const second = await discoverAgents({ roots, frontmatterCache });
  assert.equal(second.agents[0]?.model, "vendor/second");
});

test("an aborted signal settles discovery", async () => {
  const dir = await tempDir("da-agents-abort-");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    discoverAgents({
      roots: [root("project", 100, join(dir, "agents"))],
      signal: controller.signal,
    }),
  );
});
