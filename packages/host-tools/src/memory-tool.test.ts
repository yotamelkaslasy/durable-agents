import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemoryWriter, type MemoryCaps } from "@durable-agents/host-memory";
import { createMemoryTool } from "./memory-tool.js";

const CAPS: MemoryCaps = { agentNotesCap: 2_200, userProfileCap: 1_375 };

async function tool(caps: MemoryCaps = CAPS) {
  const dataDir = await mkdtemp(join(tmpdir(), `memory-tool-${Date.now()}-`));
  const writer = createMemoryWriter({ dataDir, caps });
  return { dataDir, writer, memory: createMemoryTool({ writer }) };
}

/** The model-facing text of one result. */
function text(result: { output?: readonly { type: string; text?: string }[] }): string {
  return (result.output ?? []).map((block) => block.text ?? "").join("");
}

/** The tool's structured value as a record; the schema's fields are asserted by name. */
function structured(result: { structuredOutput?: unknown }): Record<string, unknown> {
  return result.structuredOutput as unknown as Record<string, unknown>;
}

test("a listing renders the store as a frozen snapshot with a usage header", async () => {
  const { memory } = await tool();
  await memory.execute(
    { store: "agent-notes", operations: [{ kind: "add", entry: "The reader prefers Hebrew." }] },
    {} as never,
    {} as never,
  );
  const listed = await memory.execute({ store: "agent-notes" }, {} as never, {} as never);
  assert.match(text(listed), /agent-notes store — \[\d+% — 26\/2200 chars\]/);
  assert.match(text(listed), /frozen snapshot/);
  assert.match(text(listed), /The reader prefers Hebrew\./);
  assert.deepEqual(structured(listed)["entries"], ["The reader prefers Hebrew."]);
  // A listing writes nothing, so it reports no applied operation.
  assert.equal(structured(listed)["operationsApplied"], 0);
});

test("an add is durable and appears on the next call", async () => {
  const { memory, dataDir } = await tool();
  const written = await memory.execute(
    { store: "user-profile", operations: [{ kind: "add", entry: "Name: Yotam." }] },
    {} as never,
    {} as never,
  );
  assert.equal(structured(written)["operationsApplied"], 1);
  const file = await readFile(join(dataDir, "memory", "USER.md"), "utf8");
  assert.equal(file, "Name: Yotam.\n");
});

test("an overflowing batch writes nothing and names the overage in characters", async () => {
  const { memory, dataDir } = await tool({ agentNotesCap: 16, userProfileCap: 16 });
  await memory.execute(
    { store: "agent-notes", operations: [{ kind: "add", entry: "kept" }] },
    {} as never,
    {} as never,
  );
  await assert.rejects(
    memory.execute(
      {
        store: "agent-notes",
        operations: [
          { kind: "add", entry: "this would fit" },
          { kind: "add", entry: "x".repeat(16) },
        ],
      },
      {} as never,
      {} as never,
    ),
    /memory store "agent-notes" is over its 16-character cap by \d+ characters/,
  );
  // Atomicity: the first operation of the rejected batch did not land either.
  const file = await readFile(join(dataDir, "memory", "MEMORY.md"), "utf8");
  assert.equal(file, "kept\n");
});

test("the cap counts characters, not UTF-8 bytes", async () => {
  const { memory, dataDir } = await tool({ agentNotesCap: 16, userProfileCap: 16 });
  const hebrew = "אבגדהוזחטיכלמנסע"; // 16 characters, 32 UTF-8 bytes
  const result = await memory.execute(
    { store: "agent-notes", operations: [{ kind: "add", entry: hebrew }] },
    {} as never,
    {} as never,
  );
  assert.equal(structured(result)["usedChars"], 16);
  const file = await readFile(join(dataDir, "memory", "MEMORY.md"), "utf8");
  assert.equal(file, `${hebrew}\n`);
});

test("replace and remove address one uniquely matched entry", async () => {
  const { memory, dataDir } = await tool();
  await memory.execute(
    {
      store: "agent-notes",
      operations: [
        { kind: "add", entry: "deadline: Friday" },
        { kind: "add", entry: "reviewer: Dana" },
      ],
    },
    {} as never,
    {} as never,
  );
  await memory.execute(
    {
      store: "agent-notes",
      operations: [
        { kind: "replace", substring: "deadline:", content: "deadline: Monday" },
        { kind: "remove", substring: "reviewer:" },
      ],
    },
    {} as never,
    {} as never,
  );
  const file = await readFile(join(dataDir, "memory", "MEMORY.md"), "utf8");
  assert.equal(file, "deadline: Monday\n");
});

test("an ambiguous or missing target is refused with the store's reason", async () => {
  const { memory, dataDir } = await tool();
  await memory.execute(
    {
      store: "agent-notes",
      operations: [
        { kind: "add", entry: "deadline: Friday" },
        { kind: "add", entry: "deadline: Monday" },
      ],
    },
    {} as never,
    {} as never,
  );
  await assert.rejects(
    memory.execute(
      { store: "agent-notes", operations: [{ kind: "remove", substring: "deadline:" }] },
      {} as never,
      {} as never,
    ),
    /"deadline:" matches 2 entries/,
  );
  await assert.rejects(
    memory.execute(
      { store: "agent-notes", operations: [{ kind: "remove", substring: "nothing here" }] },
      {} as never,
      {} as never,
    ),
    /no entry contains "nothing here"/,
  );
  const file = await readFile(join(dataDir, "memory", "MEMORY.md"), "utf8");
  assert.equal(file, "deadline: Friday\n§\ndeadline: Monday\n");
});

test("an unknown store is refused by name instead of reaching the store layer", async () => {
  const { memory } = await tool();
  await assert.rejects(
    memory.execute({ store: "notes" }, {} as never, {} as never),
    /unknown store "notes"\. Choose "agent-notes" or "user-profile"/,
  );
});

test("a committed batch hands the host the rendered snapshot, once, for the record", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), `memory-tool-record-${Date.now()}-`));
  const writer = createMemoryWriter({ dataDir, caps: CAPS });
  const records: { rendered: string; store: string; conversationId: string }[] = [];
  const memory = createMemoryTool({
    writer,
    onWritten: async (rendered, store, conversationId) => {
      records.push({ rendered, store, conversationId });
    },
  });
  await memory.execute(
    { store: "agent-notes", operations: [{ kind: "add", entry: "a fact" }] },
    { conversationId: "conversation-1" } as never,
    {} as never,
  );
  assert.equal(records.length, 1);
  assert.equal(records[0]?.store, "agent-notes");
  assert.equal(records[0]?.conversationId, "conversation-1");
  // The record carries the post-write snapshot, header and body, not the file's raw text.
  assert.match(records[0]?.rendered ?? "", /^agent-notes store — \[/);
  assert.match(records[0]?.rendered ?? "", /a fact\n$/);
});

test("a rejected batch commits no prompt record", async () => {
  const dataDir = await mkdtemp(join(tmpdir(), `memory-tool-record-${Date.now()}-`));
  const writer = createMemoryWriter({ dataDir, caps: { agentNotesCap: 8, userProfileCap: 8 } });
  let records = 0;
  const memory = createMemoryTool({
    writer,
    onWritten: async () => {
      records += 1;
    },
  });
  await assert.rejects(
    memory.execute(
      { store: "agent-notes", operations: [{ kind: "add", entry: "far too long" }] },
      { conversationId: "conversation-1" } as never,
      {} as never,
    ),
    /over its 8-character cap/,
  );
  assert.equal(records, 0);
});
