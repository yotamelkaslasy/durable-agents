import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { AgentDefinitionError } from "./definition.js";
import { createFileSystemAgentDefinitions } from "./registry.js";

/**
 * The one filesystem provider: a cwd-sensitive snapshot, a get that re-reads the file,
 * and typed lookup failures distinguishing malformed policy flags from unknown ids.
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
    (options.body ?? "Persona body.\n")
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

async function unknownReason(promise: Promise<unknown>): Promise<AgentDefinitionError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof AgentDefinitionError);
    return error;
  }
  throw new Error("expected an AgentDefinitionError");
}

test("snapshot and get read the project and user roots", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    body: "Project reviewer.",
    description: "Review a document.",
  });
  await definition(join(home, "agents"), "helper", "helper", { description: "Help out." });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  const snapshot = await definitions.snapshot({ cwd: workspace });
  assert.equal(snapshot.complete, true);
  assert.deepEqual(
    snapshot.agents.map((agent) => [agent.id, agent.source]),
    [
      ["helper", "user"],
      ["reviewer", "project"],
    ],
  );

  const reviewer = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(reviewer.description, "Review a document.");
  assert.equal(reviewer.content, "Project reviewer.");
  const helper = await definitions.get("helper", { cwd: workspace });
  assert.equal(helper.source, "user");
});

test("the project root wins a duplicate id", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    body: "Project body.",
    description: "Project copy.",
  });
  await definition(join(home, "agents"), "reviewer", "reviewer", {
    body: "User body.",
    description: "User copy.",
  });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  const reviewer = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(reviewer.source, "project");
  assert.equal(reviewer.content, "Project body.");
});

test("a malformed project policy flag takes precedence over a valid user duplicate", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const projectRoot = join(workspace, ".agents", "agents");
  const userRoot = join(home, "agents");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  for (const field of ["omit-instructions", "agent-instructions"]) {
    const id = field;
    const projectPath = await definition(projectRoot, id, id, { flags: `${field}: 'true'` });
    await definition(userRoot, id, id, { body: "User copy." });
    const snapshot = await definitions.snapshot({ cwd: workspace });
    assert.equal(snapshot.agents.find((agent) => agent.id === id)?.source, "user");
    const error = await unknownReason(definitions.get(id, { cwd: workspace }));
    assert.equal(error.code, "AGENT_INVALID_DEFINITION");
    assert.ok(error.message.includes(projectPath));
    assert.ok(error.message.includes(`field "${field}"`));
  }
});

test("a new malformed project candidate takes precedence over a cached user summary", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(home, "agents"), "reviewer", "reviewer", { body: "User copy." });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  assert.equal((await definitions.get("reviewer", { cwd: workspace })).source, "user");
  const projectPath = await definition(
    join(workspace, ".agents", "agents"),
    "reviewer",
    "reviewer",
    {
      flags: "omit-instructions: 'true'",
    },
  );
  const error = await unknownReason(definitions.get("reviewer", { cwd: workspace }));
  assert.equal(error.code, "AGENT_INVALID_DEFINITION");
  assert.ok(error.message.includes(projectPath));
});

test("a cwd-less lookup reads the user root only", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer");
  await definition(join(home, "agents"), "helper", "helper");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  const snapshot = await definitions.snapshot();
  assert.deepEqual(
    snapshot.agents.map((agent) => agent.id),
    ["helper"],
  );
  const error = await unknownReason(definitions.get("reviewer"));
  assert.equal(error.code, "AGENT_UNKNOWN");
});

test("get carries the declared model and leaves it absent otherwise", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "assigned", "assigned", {
    model: "vendor/model-name",
  });
  await definition(join(workspace, ".agents", "agents"), "inherited", "inherited");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  const assigned = await definitions.get("assigned", { cwd: workspace });
  assert.equal(assigned.model, "vendor/model-name");
  const inherited = await definitions.get("inherited", { cwd: workspace });
  assert.equal(Object.hasOwn(inherited, "model"), false);
});

test("get carries the declared tool policy and leaves it absent otherwise", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "declared", "declared", {
    toolPolicy: "orchestrator",
  });
  await definition(join(workspace, ".agents", "agents"), "plain", "plain");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  const declared = await definitions.get("declared", { cwd: workspace });
  assert.equal(declared.toolPolicy, "orchestrator");
  const plain = await definitions.get("plain", { cwd: workspace });
  assert.equal(Object.hasOwn(plain, "toolPolicy"), false);
});

test("get re-reads the file, so an edit is visible on the next call", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const file = await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    body: "Before the edit.",
  });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  assert.equal((await definitions.get("reviewer", { cwd: workspace })).content, "Before the edit.");
  await writeFile(file, content("reviewer", { body: "After the edit." }));
  assert.equal((await definitions.get("reviewer", { cwd: workspace })).content, "After the edit.");
});

test("get re-reads the file, so a changed model is visible on the next call", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const file = await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    model: "vendor/first",
  });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  assert.equal((await definitions.get("reviewer", { cwd: workspace })).model, "vendor/first");
  await writeFile(file, content("reviewer", { model: "vendor/second" }));
  assert.equal((await definitions.get("reviewer", { cwd: workspace })).model, "vendor/second");
});

test("get re-reads independent flags after editing without stale summary metadata", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const file = await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    flags: "omit-instructions: true\nagent-instructions: false",
  });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  const before = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(before.omitInstructions, true);
  assert.equal(Object.hasOwn(before, "agentInstructions"), false);
  await writeFile(
    file,
    content("reviewer", { flags: "omit-instructions: false\nagent-instructions: true" }),
  );
  const after = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(Object.hasOwn(after, "omitInstructions"), false);
  assert.equal(after.agentInstructions, true);
});

test("a malformed candidate flag returns AGENT_INVALID_DEFINITION without a loadable child", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const root = join(workspace, ".agents", "agents");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  for (const field of ["omit-instructions", "agent-instructions"]) {
    const path = await definition(root, field, field, { flags: `${field}: 'true'` });
    const snapshot = await definitions.snapshot({ cwd: workspace });
    assert.equal(
      snapshot.agents.some((agent) => agent.id === field),
      false,
    );
    const error = await unknownReason(definitions.get(field, { cwd: workspace }));
    assert.equal(error.code, "AGENT_INVALID_DEFINITION");
    assert.ok(error.message.includes(path));
    assert.ok(error.message.includes(field));
    assert.match(error.message, /must be a boolean/);
  }
  const missing = await unknownReason(definitions.get("missing", { cwd: workspace }));
  assert.equal(missing.code, "AGENT_UNKNOWN");
});

test("an escaped malformed project candidate cannot block a valid user duplicate", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const project = join(workspace, ".agents", "agents");
  const outside = await tempDir("da-agents-outside-");
  await definition(outside, "reviewer", "reviewer", { flags: "omit-instructions: 'true'" });
  await mkdir(project, { recursive: true });
  await symlink(join(outside, "reviewer"), join(project, "reviewer"), "dir");
  await definition(join(home, "agents"), "reviewer", "reviewer", { body: "User copy." });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  const reviewer = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(reviewer.source, "user");
  assert.equal(reviewer.content, "User copy.");
});

test("an escaped malformed candidate is unknown, not an invalid definition", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const project = join(workspace, ".agents", "agents");
  const outside = await tempDir("da-agents-outside-");
  const target = await definition(outside, "reviewer", "reviewer", {
    flags: "omit-instructions: 'true'",
  });
  await mkdir(project, { recursive: true });
  await symlink(join(outside, "reviewer"), join(project, "reviewer"), "dir");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  const error = await unknownReason(definitions.get("reviewer", { cwd: workspace }));
  assert.equal(error.code, "AGENT_UNKNOWN");
  assert.equal(error.message.includes(target), false);
});

test("a malformed user duplicate does not outrank a valid project definition", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer", {
    body: "Project copy.",
  });
  await definition(join(home, "agents"), "reviewer", "reviewer", {
    flags: "agent-instructions: 'true'",
  });
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  const reviewer = await definitions.get("reviewer", { cwd: workspace });
  assert.equal(reviewer.source, "project");
  assert.equal(reviewer.content, "Project copy.");
});

test("a flag malformed after a valid get refuses the next dispatch, not as unknown", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const path = await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  await definitions.get("reviewer", { cwd: workspace });
  await writeFile(path, content("reviewer", { flags: 'agent-instructions: "true"' }));
  const error = await unknownReason(definitions.get("reviewer", { cwd: workspace }));
  assert.equal(error.code, "AGENT_INVALID_DEFINITION");
  assert.ok(error.message.includes(path));
  assert.ok(error.message.includes("agent-instructions"));
});

test("an unknown id is AGENT_UNKNOWN and names the id and both roots", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  const error = await unknownReason(definitions.get("missing", { cwd: workspace }));
  assert.equal(error.code, "AGENT_UNKNOWN");
  assert.match(error.message, /agent definition "missing" is unknown/);
  assert.ok(error.message.includes(join(workspace, ".agents", "agents")));
  assert.ok(error.message.includes(join(home, "agents")));
});

test("an invalid id, a skipped definition and a non-internal definition are unknown", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const agentsRoot = join(workspace, ".agents", "agents");
  await mkdir(join(agentsRoot, "disabled"), { recursive: true });
  await writeFile(
    join(agentsRoot, "disabled", "agent.md"),
    "---\nid: disabled\ndescription: Review it.\nenabled: false\n---\nBody",
  );
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });

  for (const id of ["Bad_Id", "disabled", "missing"]) {
    const error = await unknownReason(definitions.get(id, { cwd: workspace }));
    assert.equal(error.code, "AGENT_UNKNOWN", id);
  }
});

test("a definition that becomes malformed after discovery invalidates and answers unknown", async () => {
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  const file = await definition(join(workspace, ".agents", "agents"), "reviewer", "reviewer");
  const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
  await definitions.get("reviewer", { cwd: workspace });

  await writeFile(file, "---\nid: [\n---\nBody");
  const error = await unknownReason(definitions.get("reviewer", { cwd: workspace }));
  assert.equal(error.code, "AGENT_UNKNOWN");
  assert.match(error.message, /no longer parses/);
  // The invalid file is not a loadable catalog entry on the next snapshot either.
  const snapshot = await definitions.snapshot({ cwd: workspace });
  assert.deepEqual(snapshot.agents, []);
});

test("snapshot reports incomplete when a root cannot be read", async (t) => {
  if (typeof process.getuid === "function" && process.getuid() === 0) {
    t.skip("permission-denied fixture cannot run as root");
    return;
  }
  const workspace = await tempDir("da-agents-ws-");
  const home = await tempDir("da-agents-home-");
  await mkdir(join(home, "agents"), { recursive: true });
  await chmod(join(home, "agents"), 0o000);
  try {
    const definitions = createFileSystemAgentDefinitions({ userAgentsHome: home });
    const snapshot = await definitions.snapshot({ cwd: workspace });
    assert.equal(snapshot.complete, false);
  } finally {
    await chmod(join(home, "agents"), 0o755);
  }
});
