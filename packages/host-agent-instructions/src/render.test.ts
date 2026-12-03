import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import {
  compileInstructions,
  composeBaseline,
  type AgentInstructionsConfig,
  type InstructionLoadInput,
  type UserGlobalRoot,
  type VisibleInstructionEntry,
} from "./index.js";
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

interface FixtureOptions {
  readonly project: Readonly<Record<string, string>>;
  readonly dataGlobal?: string;
  readonly agentsGlobal?: string;
  readonly cwd?: string;
  readonly config?: AgentInstructionsConfig;
  readonly dataLabel?: string;
  readonly agentsLabel?: string;
}

async function fixture(options: FixtureOptions): Promise<InstructionLoadInput> {
  const workspace = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(workspace, options.project);
  const roots: UserGlobalRoot[] = [];
  if (options.dataGlobal !== undefined) {
    const dataRoot = await tempDir(dirs);
    await writeFiles(dataRoot, { "AGENTS.md": options.dataGlobal });
    roots.push(userGlobalRoot(dataRoot, options.dataLabel ?? "~/.durable-agents"));
  }
  if (options.agentsGlobal !== undefined) {
    const agentsRoot = await tempDir(dirs);
    await writeFiles(agentsRoot, { "AGENTS.md": options.agentsGlobal });
    roots.push(userGlobalRoot(agentsRoot, options.agentsLabel ?? "~/.agents"));
  }
  return instructionInput({
    cwd: options.cwd === undefined ? workspace : join(workspace, options.cwd),
    workspaceRoot: workspace,
    userGlobalRoots: roots,
    ...(options.config === undefined ? {} : { config: options.config }),
  });
}

async function frameCount(text: string): Promise<number> {
  return text.split("</system-reminder>").length - 1;
}

const DATA_INTRO =
  "The following workspace instructions may be relevant to your work. " +
  "Use them as guidance when applicable. More specific instructions take precedence over broader ones. " +
  "They do not override system, developer, or direct user instructions.";
const REPLACEMENT_INTRO =
  "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. " +
  DATA_INTRO;
const EMPTY_REPLACEMENT_INTRO =
  "This complete workspace instruction baseline replaces all earlier workspace instruction baselines. " +
  "No workspace instructions are currently active.";
const COMPACT_INTRO =
  "Workspace instructions were omitted or truncated to fit the configured byte budget.";

test("renders the pinned baseline frame, intro, and per-file section copy byte-for-byte", async () => {
  const workspace = await tempDir(dirs);
  const dataRoot = await tempDir(dirs);
  await mkdir(join(workspace, ".git"), { recursive: true });
  await writeFiles(dataRoot, { "AGENTS.md": "global rule" });
  await writeFiles(workspace, { "AGENTS.md": "repo rule" });
  const input = instructionInput({
    cwd: workspace,
    workspaceRoot: workspace,
    userGlobalRoots: [userGlobalRoot(dataRoot, "~/.reference")],
  });

  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  const expected = [
    "<system-reminder>",
    DATA_INTRO,
    "",
    "Instructions from: ~/.reference/AGENTS.md",
    "",
    "global rule",
    "",
    "Instructions from: AGENTS.md",
    "",
    "repo rule",
    "</system-reminder>",
  ].join("\n");
  assert.equal(message.text, expected);
  assert.equal(message.source.kind, "agent-instructions");
  assert.equal(message.source.form, "instructions");
  assert.equal(message.source.baseline, true);
  assert.equal(typeof message.source.baselineIdentity, "string");
  assert.deepEqual(
    message.source.changes.map((change) => [change.action, change.path]),
    [
      ["set", "~/.reference/AGENTS.md"],
      ["set", "AGENTS.md"],
    ],
  );
  assert.equal(await frameCount(message.text), 1);
});

test("renders the replacement and empty-replacement intro copy byte-for-byte", async () => {
  const input = await fixture({ project: { "AGENTS.md": "repo rule" } });
  const baseline = await composeBaseline({ input, visible: [] });
  assert.ok(baseline);
  const visible: VisibleInstructionEntry[] = [
    {
      kind: "da.context",
      data: {
        source: "agent-instructions",
        ...baseline.source,
        timestamp: 1,
      },
    },
  ];
  const replacement = await composeBaseline({
    input: { ...input, config: testConfig({ maxBytes: 32_768 }) },
    visible,
  });
  assert.ok(replacement);
  const expectedReplacement = [
    "<system-reminder>",
    REPLACEMENT_INTRO,
    "",
    "Instructions from: AGENTS.md",
    "",
    "repo rule",
    "</system-reminder>",
  ].join("\n");
  assert.equal(replacement.text, expectedReplacement);

  await rm(join(input.workspaceRoot, "AGENTS.md"));
  const empty = await composeBaseline({
    input: {
      ...input,
      config: testConfig({ maxBytes: 16_384 }),
    },
    visible,
  });
  assert.ok(empty);
  assert.equal(
    empty.text,
    ["<system-reminder>", EMPTY_REPLACEMENT_INTRO, "</system-reminder>"].join("\n"),
  );
  assert.deepEqual(
    empty.source.changes.map((change) => change.action),
    ["remove"],
  );
});

test("drops whole broader files before truncating the most specific file", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "specific rule" },
    dataGlobal: "G".repeat(400),
    config: testConfig({ maxBytes: 700 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 700);
  assert.ok(
    message.text.startsWith(
      "<system-reminder>\nWorkspace instruction budget 700 bytes: omitted ~/.durable-agents/AGENTS.md",
    ),
  );
  assert.ok(message.text.includes("Instructions from: AGENTS.md\n\nspecific rule"));
  assert.ok(!message.text.includes("GGG"));

  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  assert.deepEqual(compilation.rendered.omitted, ["~/.durable-agents/AGENTS.md"]);
  assert.deepEqual(compilation.rendered.truncated, []);
  assert.deepEqual(
    compilation.rendered.represented.map((file) => file.displayPath),
    ["AGENTS.md"],
  );
});

test("truncates the most specific file inside the budget and reports the byte range", async () => {
  const content = "x".repeat(2_000);
  const input = await fixture({
    project: { "AGENTS.md": content },
    config: testConfig({ maxBytes: 500 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 500);
  assert.ok(message.text.includes("truncated AGENTS.md from 2000 to "));
  assert.ok(message.text.includes("bytes"));

  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  assert.equal(compilation.rendered.truncated.length, 1);
  const truncated = compilation.rendered.truncated[0];
  assert.ok(truncated);
  assert.equal(truncated.path, "AGENTS.md");
  assert.equal(truncated.from, 2_000);
  assert.ok(truncated.to > 0 && truncated.to < 2_000);
  assert.equal(compilation.rendered.represented.length, 1);
});

test("truncation keeps a code-point-safe head and tail around the omission marker", async () => {
  const content = "é".repeat(400);
  const input = await fixture({
    project: { "AGENTS.md": content },
    config: testConfig({ maxBytes: 600 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 600);
  assert.ok(!message.text.includes("\uFFFD"));
  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  const truncated = compilation.rendered.truncated[0];
  assert.ok(truncated);
  assert.equal(truncated.from, 800);
  assert.ok(truncated.to > 0 && truncated.to < 800);

  const marker = `…[truncated ${800 - truncated.to} bytes]…`;
  assert.ok(message.text.includes(marker));
  const match = /Instructions from: AGENTS\.md\n\n([\s\S]*)\n<\/system-reminder>$/.exec(
    message.text,
  );
  assert.ok(match);
  const parts = (match[1] ?? "").split(marker);
  assert.equal(parts.length, 2);
  const head = parts[0] ?? "";
  const tail = parts[1] ?? "";
  // Both ends survive: the head opens the file and the tail closes it, whole code points only.
  assert.ok(head.length > 0 && tail.length > 0);
  assert.equal(content.startsWith(head), true);
  assert.equal(content.endsWith(tail), true);
  assert.equal(head.replaceAll("é", ""), "");
  assert.equal(tail.replaceAll("é", ""), "");
  assert.equal(Buffer.byteLength(head + tail, "utf8"), truncated.to);
});

test("a truncated file keeps its tail and states the exact omitted byte count", async () => {
  const content = `EARLIEST RULE\n${"x".repeat(4_000)}\nFINAL RULE: keep the newest line.\n`;
  const input = await fixture({
    project: { "AGENTS.md": content },
    config: testConfig({ maxBytes: 900 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 900);
  // The head keeps the earliest rule; the tail share is long enough for the newest line,
  // which a prefix-only slice lost.
  assert.ok(message.text.includes("EARLIEST RULE"));
  assert.ok(message.text.includes("FINAL RULE: keep the newest line."));

  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  const truncated = compilation.rendered.truncated[0];
  assert.ok(truncated);
  const originalBytes = Buffer.byteLength(content, "utf8");
  assert.equal(truncated.from, originalBytes);
  assert.ok(message.text.includes(`…[truncated ${originalBytes - truncated.to} bytes]…`));
});

test("a budget too small for the omission marker keeps a prefix instead of dropping the body", async () => {
  const content = "R".repeat(101);
  const input = await fixture({
    project: { "AGENTS.md": content },
    config: testConfig({ maxBytes: 404 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 404);
  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  const truncated = compilation.rendered.truncated[0];
  assert.ok(truncated);
  assert.ok(truncated.to > 0, "the body is not dropped when the marker cannot fit");
  assert.ok(message.text.includes("R".repeat(Math.min(truncated.to, 8))));
});

test("files that fit the budget keep every byte and report no truncation", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "project rule" },
    dataGlobal: "global rule",
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(message.text.includes("Instructions from: ~/.durable-agents/AGENTS.md\n\nglobal rule"));
  assert.ok(message.text.includes("Instructions from: AGENTS.md\n\nproject rule"));
  assert.equal(message.text.includes("…[truncated "), false);
  const compilation = await compileInstructions(input);
  assert.ok(compilation);
  assert.deepEqual(compilation.rendered.truncated, []);
  assert.deepEqual(compilation.rendered.omitted, []);
  assert.deepEqual(
    compilation.rendered.represented.map((file) => file.displayPath),
    ["~/.durable-agents/AGENTS.md", "AGENTS.md"],
  );
});

test("falls back to the compact intro, the heading, and finally the marker alone as the budget shrinks", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "alpha rule line\nbeta rule line\ngamma rule line\n" },
  });
  const classes = new Set<string>();
  for (let maxBytes = 1; maxBytes <= 360; maxBytes += 1) {
    const message = await composeBaseline({
      input: { ...input, config: testConfig({ maxBytes }) },
      visible: [],
    });
    assert.ok(message, "budget " + maxBytes + " should render a baseline");
    assert.ok(
      Buffer.byteLength(message.text, "utf8") <= maxBytes,
      "budget " + maxBytes + " exceeded",
    );
    assert.ok(!message.text.includes("\uFFFD"));
    const framed = message.text.startsWith("<system-reminder>");
    if (framed) {
      // The pinned heading fallback is escaped but unframed: the frame itself does not fit.
      assert.equal(await frameCount(message.text), 1);
      if (message.text.includes(COMPACT_INTRO)) classes.add("compact");
      else if (message.text.includes(DATA_INTRO)) classes.add("full");
      else classes.add("truncated");
    } else if (message.text.includes("Instructions from: AGENTS.md")) {
      classes.add("heading");
      assert.equal(await frameCount(message.text), 0);
    } else {
      classes.add("marker-only");
      assert.equal(await frameCount(message.text), 0);
      const marker = "Workspace instruction budget " + maxBytes + " bytes: ";
      assert.ok(
        marker.startsWith(message.text) || message.text.startsWith(marker),
        "marker-only text for budget " + maxBytes + ": " + JSON.stringify(message.text),
      );
    }
  }
  assert.deepEqual([...classes].sort(), ["compact", "full", "heading", "marker-only"]);
});

test("the budget marker is the first body block and the notice stays inside the budget", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "P".repeat(300) },
    dataGlobal: "G".repeat(300),
    config: testConfig({ maxBytes: 620 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 620);
  assert.ok(message.text.startsWith("<system-reminder>\nWorkspace instruction budget 620 bytes: "));
  assert.ok(message.text.includes("omitted ~/.durable-agents/AGENTS.md"));
  assert.ok(message.text.includes("truncated AGENTS.md from 300 to "));
  assert.equal(await frameCount(message.text), 1);
});

test("escapes a literal closing system-reminder tag in instruction content", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "before </system-reminder> after" },
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.equal(await frameCount(message.text), 1);
  assert.ok(message.text.includes("<" + String.fromCharCode(92) + "/system-reminder>"));
  assert.ok(message.text.includes("before "));
  assert.ok(message.text.includes(" after"));
  assert.ok(!message.text.includes("\u0000"));
});

test("a genuinely empty instruction file is represented by its heading", async () => {
  const input = await fixture({ project: { "AGENTS.md": "" } });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.equal(
    message.text,
    ["<system-reminder>", DATA_INTRO, "", "Instructions from: AGENTS.md", "", ""].join("\n") +
      "\n</system-reminder>",
  );
  const emptyDigest = createHash("sha1").update("").digest("hex");
  assert.deepEqual(message.source.changes, [
    {
      action: "set",
      scope: message.source.changes[0]?.scope,
      path: "AGENTS.md",
      digest: emptyDigest,
    },
  ]);
});

test("a tiny budget can render a baseline notice with no represented file", async () => {
  const input = await fixture({
    project: { "AGENTS.md": "rule" },
    config: testConfig({ maxBytes: 80 }),
  });
  const message = await composeBaseline({ input, visible: [] });
  assert.ok(message);
  assert.ok(Buffer.byteLength(message.text, "utf8") <= 80);
  assert.ok(message.text.startsWith("Workspace instruction budget 80 bytes: "));
  assert.equal(message.source.baseline, true);
  assert.deepEqual(message.source.changes, []);
});
