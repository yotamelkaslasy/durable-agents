/**
 * Deterministic real-format synthetic journals for A0. The fixture writes only the owned output
 * directory, never a real store, and keeps every identity, sequence and timestamp seeded.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compressZstdFrame } from "../packages/host-storage/src/index.js";
import {
  CensusError,
  type CensusConversationId,
  type CensusEntryId,
  type CensusScenario,
  type CensusStorageWrite,
  type SyntheticProvenanceV1,
} from "./session-journal-census-model.js";

const GENERATOR_VERSION = "session-journal-census-fixtures-v1";
export const SYNTHETIC_GENERATOR_SHA256 = createHash("sha256")
  .update(GENERATOR_VERSION)
  .digest("hex");

const CREATED_AT = 1_763_856_000_000;

export type SyntheticOptions = {
  readonly scenario: CensusScenario | "all";
  readonly seed: number;
  readonly compression: "none" | "zstd";
  readonly baseSessions?: number;
  readonly unrelatedTurns?: number;
  readonly payloadBytes?: number;
  readonly corpusMember?: "small" | "large" | "selected-prefix";
  readonly largeSessions?: number;
  readonly earlierSelectedTurns?: number;
  readonly selectedSessionId?: string;
};

export type SyntheticCorpus = {
  readonly dataDir: string;
  readonly sessionsRoot: string;
  readonly selectedSessions: readonly string[];
  readonly allSessions: readonly string[];
  readonly provenance: SyntheticProvenanceV1;
};

function seededBytes(seed: number, count: number): string {
  let state = seed >>> 0;
  const bytes = Buffer.alloc(count);
  for (let index = 0; index < count; index += 1) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    bytes[index] = state & 0xff;
  }
  return bytes.toString("base64");
}

function header(id: string, conversationId: number): string {
  return JSON.stringify({
    format: 1,
    type: "header",
    version: 1,
    id,
    conversation: String(conversationId),
    cwd: "/fixture",
    createdAt: CREATED_AT,
  });
}

function catalog(id: string, conversationId: number): string {
  return JSON.stringify({
    format: 1,
    type: "session",
    version: 1,
    id,
    conversation: String(conversationId),
    cwd: "/fixture",
    createdAt: CREATED_AT,
  });
}

function commit(seq: number, writes: readonly CensusStorageWrite[]): string {
  return JSON.stringify({ format: 1, type: "commit", seq, writes });
}

function conversation(
  id: number,
  parent?: { readonly conversationId: number; readonly at: number },
): CensusStorageWrite {
  return {
    type: "conversation",
    value: {
      id: id as CensusConversationId,
      ...(parent === undefined
        ? {}
        : {
            parent: {
              conversationId: parent.conversationId as CensusConversationId,
              at: parent.at as CensusEntryId,
            },
          }),
    },
  };
}

function entry(id: number, conversationId: number, text: string): CensusStorageWrite {
  return {
    type: "entry",
    value: {
      id: id as CensusEntryId,
      conversationId: conversationId as CensusConversationId,
      kind: "message",
      data: { text },
    },
  };
}

function entryWithKind(
  id: number,
  conversationId: number,
  kind: string,
  data: Record<string, unknown>,
  head?: number,
): CensusStorageWrite {
  return {
    type: "entry",
    value: {
      id: id as CensusEntryId,
      conversationId: conversationId as CensusConversationId,
      kind,
      data: data as never,
      ...(head === undefined ? {} : { head: head as CensusEntryId }),
    },
  };
}

function createDocument(
  id: number,
  kind: string,
  conversationId: number,
  value: Record<string, unknown>,
): CensusStorageWrite {
  return {
    type: "document.create",
    record: {
      id: id as never,
      kind,
      scope: { kind: "conversation", conversationId: conversationId as never },
      history: "latest",
      fork: "current",
    },
    content: { version: 1, kind: "base", value: value as never },
  };
}

function changeDocument(
  id: number,
  version: number,
  value: Record<string, unknown>,
): CensusStorageWrite {
  return {
    type: "document.change",
    id: id as never,
    content: { version, kind: "base", value: value as never },
  };
}

function retireDocument(id: number): CensusStorageWrite {
  return { type: "document.retire", id: id as never };
}

type FixtureTaskId = Extract<CensusStorageWrite, { type: "task" }>["value"]["id"];

function terminalTask(id: number, conversationId: number, owner?: number): CensusStorageWrite {
  return {
    type: "task",
    value: {
      id: id as FixtureTaskId,
      conversationId: conversationId as never,
      kind: "fixture",
      version: 1,
      input: {},
      background: false,
      abortRequested: false,
      ...(owner === undefined ? {} : { owner: owner as FixtureTaskId }),
      state: { status: "terminal", outcome: { status: "completed", result: {} } },
    },
  };
}

function factDocuments(
  conversationId: number,
  entryId: number,
  taskId: string,
): CensusStorageWrite[] {
  const conversation = { kind: "conversation" as const, conversationId: conversationId as never };
  const create = (
    id: string,
    kind: string,
    value: Record<string, unknown>,
    key?: string,
  ): CensusStorageWrite => ({
    type: "document.create",
    record: {
      id: id as never,
      kind,
      scope: conversation,
      history: "latest",
      fork: "current",
      ...(key === undefined ? {} : { key }),
    },
    content: { version: 1, kind: "base", value: value as never },
  });
  const at = CREATED_AT + entryId;
  return [
    create("doc-message-times", "da.message-times", { received: { [String(entryId)]: at } }),
    create("doc-turn-times", "da.turn-times", {
      brackets: { [String(entryId)]: { openedAt: at, closedAt: at + 10 } },
    }),
    create("doc-request-timings", "da.request-timings", {
      requests: {
        [`${String(entryId)}:0`]: { startedAt: at, firstChunkAt: at + 1, settledAt: at + 2 },
      },
    }),
    create("doc-request-options", "da.request-options", {
      requests: { [`${String(entryId)}:0`]: { maxTokens: 4_096 } },
    }),
    create(
      "command-1",
      "da.command",
      {
        id: "command-1",
        command: "compact",
        state: "done",
        summary: "Compacted",
        createdAt: at,
        source: "command",
        anchorEntryId: String(entryId),
      },
      "command-1",
    ),
    create(
      `retry:${taskId}:2`,
      "da.request-retry",
      {
        id: `retry:${taskId}:2`,
        attempt: 2,
        maxAttempts: 3,
        error: "transient",
        delayMs: 5,
        at: at + 5,
        scheduledAt: at,
        state: "scheduled",
        anchorEntryId: String(entryId),
        taskId,
      },
      `retry:${taskId}:2`,
    ),
    {
      type: "task",
      value: {
        id: Number(taskId) as FixtureTaskId,
        conversationId: conversationId as never,
        kind: "fixture",
        version: 1,
        input: {},
        background: false,
        abortRequested: false,
        state: { status: "terminal", outcome: { status: "completed", result: {} } },
      },
    },
  ];
}

async function writeJournal(file: string, lines: readonly string[]): Promise<void> {
  if (file.endsWith(".zstd")) {
    const frames: Buffer[] = [];
    for (const line of lines) frames.push(await compressZstdFrame(`${line}\n`));
    await writeFile(file, Buffer.concat(frames), { flag: "wx", mode: 0o600 });
    return;
  }
  await writeFile(file, `${lines.join("\n")}\n`, { flag: "wx", mode: 0o600 });
}

async function writeSessionJournal(
  sessionsRoot: string,
  sessionId: string,
  suffix: string,
  lines: readonly string[],
): Promise<void> {
  const directory = join(sessionsRoot, "fixture", sessionId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeJournal(join(directory, `session.v1.jsonl${suffix}`), lines);
}

/**
 * Write the selected session plus unrelated sessions, adding the named topology for one of the closed
 * positive scenarios. Every journal is a real v1 journal; only the generated corpus is written.
 */
export async function createSyntheticCorpus(
  dataDir: string,
  options: SyntheticOptions,
): Promise<SyntheticCorpus> {
  if (options.scenario === "all") {
    throw new CensusError(
      "CENSUS_SCHEMA_UNSUPPORTED",
      "synthetic all is not implemented; run one named scenario",
      { field: "--synthetic" },
    );
  }
  const scenario = options.scenario;
  if (!Number.isSafeInteger(options.seed) || options.seed <= 0 || options.seed > 0xffff_ffff) {
    throw new CensusError("CENSUS_INPUT_INVALID", "seed must be a nonzero uint32", {
      field: "--seed",
    });
  }
  const baseSessions = options.baseSessions ?? 2;
  const unrelatedTurns = options.unrelatedTurns ?? 2;
  const payloadBytes = options.payloadBytes ?? 64;
  const largeSessions = options.largeSessions ?? 0;
  const earlierSelectedTurns = options.earlierSelectedTurns ?? 0;
  for (const [value, field] of [
    [baseSessions, "baseSessions"],
    [unrelatedTurns, "unrelatedTurns"],
    [payloadBytes, "payloadBytes"],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a positive integer`, {
        field,
      });
    }
  }
  for (const [value, field] of [
    [largeSessions, "largeSessions"],
    [earlierSelectedTurns, "earlierSelectedTurns"],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new CensusError("CENSUS_INPUT_INVALID", `${field} must be a nonnegative integer`, {
        field,
      });
    }
  }
  const selectedTurns = 16;
  const totalSessions = baseSessions + largeSessions;
  const sessionsRoot = join(dataDir, "sessions");
  await mkdir(sessionsRoot, { recursive: true, mode: 0o700 });
  const suffix = options.compression === "zstd" ? ".zstd" : "";
  const allSessions: string[] = [];
  let seq = 0;
  const entryBase = totalSessions >= 1_000 ? totalSessions + 1_000 : 1_000;
  const taskBase = Math.max(9_001, entryBase + totalSessions * Math.max(1, unrelatedTurns) + 1_000);
  let nextEntry = entryBase;

  // A fork names an already committed parent entry, so its parent session is written first.
  let forkParent: { readonly conversationId: number; readonly at: number } | undefined;
  if (scenario === "fork-compaction") {
    const parentConversationId = totalSessions + 1;
    const parentSessionId = "session-fixture-parent";
    const parentLines = [
      header(parentSessionId, parentConversationId),
      catalog(parentSessionId, parentConversationId),
    ];
    seq += 1;
    parentLines.push(commit(seq, [conversation(parentConversationId)]));
    let parentAt = 0;
    for (let turn = 1; turn <= 2; turn += 1) {
      const entryId = nextEntry;
      nextEntry += 1;
      seq += 1;
      const text = seededBytes(options.seed + 100_000 + turn, payloadBytes);
      parentLines.push(
        commit(seq, [entry(entryId, parentConversationId, `parent:${String(turn)}:${text}`)]),
      );
      parentAt = entryId;
    }
    await writeSessionJournal(sessionsRoot, parentSessionId, suffix, parentLines);
    allSessions.push(parentSessionId);
    forkParent = { conversationId: parentConversationId, at: parentAt };
  }

  for (let conversationId = 1; conversationId <= totalSessions; conversationId += 1) {
    const selected = conversationId === 1;
    const sessionId = selected
      ? (options.selectedSessionId ?? "session-fixture-selected")
      : `session-fixture-${conversationId}`;
    allSessions.push(sessionId);
    const lines = [header(sessionId, conversationId), catalog(sessionId, conversationId)];
    seq += 1;
    lines.push(commit(seq, [conversation(conversationId, selected ? forkParent : undefined)]));
    const turns = selected ? selectedTurns : unrelatedTurns;
    const firstSelectedEntry = nextEntry;
    if (selected && earlierSelectedTurns > 0) {
      const earlierBase = Math.max(totalSessions + 1, entryBase - 100);
      for (let turn = 1; turn <= earlierSelectedTurns; turn += 1) {
        const text = seededBytes(options.seed + 700_000 + turn, payloadBytes);
        seq += 1;
        lines.push(
          commit(seq, [
            entry(
              earlierBase + turn - 1,
              conversationId,
              `selected:earlier:${String(turn)}:${text}`,
            ),
          ]),
        );
      }
    }
    for (let turn = 1; turn <= turns; turn += 1) {
      const text = seededBytes(options.seed + conversationId * 1_000 + turn, payloadBytes);
      seq += 1;
      lines.push(
        commit(seq, [
          entry(
            nextEntry,
            conversationId,
            `${selected ? "selected" : "unrelated"}:${String(turn)}:${text}`,
          ),
        ]),
      );
      nextEntry += 1;
    }
    if (selected) {
      if (scenario === "host-doc-chain") {
        seq += 1;
        lines.push(
          commit(seq, factDocuments(conversationId, firstSelectedEntry, String(taskBase))),
        );
      } else if (scenario === "mixed-batch") {
        const mixedEntry = nextEntry;
        nextEntry += 1;
        const at = CREATED_AT + mixedEntry;
        seq += 1;
        lines.push(
          commit(seq, [
            entry(
              mixedEntry,
              conversationId,
              `selected:mixed:${seededBytes(options.seed + 900_001, payloadBytes)}`,
            ),
            createDocument(50_001, "da.message-times", conversationId, {
              received: { [String(mixedEntry)]: at },
            }),
          ]),
        );
      } else if (scenario === "document-lifecycle") {
        const firstEntry = firstSelectedEntry;
        const secondEntry = firstSelectedEntry + 1;
        seq += 1;
        lines.push(
          commit(seq, [
            createDocument(50_101, "da.message-times", conversationId, {
              received: { [String(firstEntry)]: CREATED_AT + firstEntry },
            }),
          ]),
        );
        seq += 1;
        lines.push(
          commit(seq, [
            changeDocument(50_101, 2, {
              received: {
                [String(firstEntry)]: CREATED_AT + firstEntry,
                [String(secondEntry)]: CREATED_AT + secondEntry,
              },
            }),
          ]),
        );
        seq += 1;
        lines.push(commit(seq, [retireDocument(50_101)]));
        seq += 1;
        lines.push(
          commit(seq, [
            createDocument(50_102, "da.message-times", conversationId, {
              received: { [String(secondEntry)]: CREATED_AT + secondEntry },
            }),
          ]),
        );
      } else if (scenario === "notices-codemode") {
        const noticeEntry = nextEntry;
        nextEntry += 1;
        seq += 1;
        lines.push(
          commit(seq, [
            entryWithKind(noticeEntry, conversationId, "notice", {
              level: "info",
              text: "fixture notice",
              code: "FIXTURE_NOTICE",
            }),
          ]),
        );
        const toolEntry = nextEntry;
        nextEntry += 1;
        seq += 1;
        lines.push(
          commit(seq, [
            entryWithKind(toolEntry, conversationId, "tool", {
              tool: "fixture_tool",
              callId: "call-1",
              input: { path: "/fixture" },
              output: { ok: true },
            }),
          ]),
        );
      } else if (scenario === "delegation-deep") {
        seq += 1;
        lines.push(
          commit(seq, [
            terminalTask(taskBase, conversationId),
            terminalTask(taskBase + 1, conversationId, taskBase),
            terminalTask(taskBase + 2, conversationId, taskBase + 1),
          ]),
        );
      } else if (scenario === "delegation-wide") {
        seq += 1;
        lines.push(
          commit(seq, [
            terminalTask(taskBase + 100, conversationId),
            terminalTask(taskBase + 101, conversationId, taskBase + 100),
            terminalTask(taskBase + 102, conversationId, taskBase + 100),
            terminalTask(taskBase + 103, conversationId, taskBase + 100),
          ]),
        );
      } else if (scenario === "fork-compaction") {
        const markerEntry = nextEntry;
        nextEntry += 1;
        seq += 1;
        lines.push(
          commit(seq, [
            entryWithKind(
              markerEntry,
              conversationId,
              "pi.compaction",
              { summary: "Fixture compaction", shadowedCount: 1 },
              firstSelectedEntry,
            ),
          ]),
        );
      }
    }
    await writeSessionJournal(sessionsRoot, sessionId, suffix, lines);
  }

  if (scenario === "foreign-writer") {
    const foreignConversationId = totalSessions + 1;
    const foreignSessionId = "session-fixture-foreign";
    const foreignEntry = nextEntry;
    nextEntry += 1;
    const lines = [
      header(foreignSessionId, foreignConversationId),
      catalog(foreignSessionId, foreignConversationId),
    ];
    seq += 1;
    lines.push(commit(seq, [conversation(foreignConversationId)]));
    seq += 1;
    lines.push(
      commit(seq, [
        entry(foreignEntry, 1, `foreign:${seededBytes(options.seed + 900_002, payloadBytes)}`),
      ]),
    );
    await writeSessionJournal(sessionsRoot, foreignSessionId, suffix, lines);
    allSessions.push(foreignSessionId);
  }

  const provenance: SyntheticProvenanceV1 = {
    schema: "phase-a-synthetic-provenance-v1",
    scenario,
    seed: options.seed,
    generatorSha256: SYNTHETIC_GENERATOR_SHA256,
    parameters: {
      baseSessions: totalSessions,
      unrelatedTurns,
      selectedTurns,
      payloadBytes,
    },
  };
  return {
    dataDir,
    sessionsRoot,
    selectedSessions: ["session-fixture-selected"],
    allSessions,
    provenance,
  };
}
