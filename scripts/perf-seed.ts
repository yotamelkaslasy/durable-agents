/** Real-host bootstrap and storage-minted frame-v1 histories; never a user store. */
import { lstat, mkdir, readdir, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { conversationId } from "../packages/host-session/src/index.js";
import { SessionJournalStorage } from "../packages/host-storage/src/session-journal.js";
import { sessionStorageConfig } from "../packages/host-storage/src/session-config.js";
import { openTestHost, type TestHostOptions } from "../apps/backend/src/testing/test-host.js";
import {
  fixtureEntries,
  isBrowserFixture,
  MODEL,
  STREAM_TOKENS_PER_SECOND,
  turnPrompt,
  turnReply,
  type BrowserFixtureId,
} from "./perf-fixtures.js";
import { PerfError } from "./perf-report.js";

// Chord is ESM-only: resolve its exported package manifest from the existing owner,
// not require.resolve("chord/context") (which has no require export condition).
const backendRequire = createRequire(new URL("../apps/backend/package.json", import.meta.url));
const chordPackage = backendRequire.resolve("@earendil-works/chord/package.json");
const { BACKGROUND_CONTEXT } = (await import(
  new URL("./dist/context/index.js", pathToFileURL(chordPackage)).href
)) as { BACKGROUND_CONTEXT: Parameters<typeof SessionJournalStorage.open>[1] };

type Batches = Parameters<SessionJournalStorage["commit"]>[0];
type EntryWrite = Extract<Batches[number][number], { type: "entry" }>;
type EntryId = EntryWrite["value"]["id"];
type SeedStorage = Pick<
  SessionJournalStorage,
  "conversationIdFor" | "scanEntries" | "mintId" | "commit" | "close"
>;

/** The storage-open boundary alone is replaceable for refusal/cleanup tests. */
export interface PrepareFixturePorts {
  readonly openStorage?: (
    config: Parameters<typeof SessionJournalStorage.open>[0],
    context: Parameters<typeof SessionJournalStorage.open>[1],
  ) => Promise<SeedStorage>;
}

/** Scalar facts only: no host, view, entry array, storage or collector is retained. */
export interface PreparedFixture {
  readonly fixtureId: BrowserFixtureId;
  readonly runRoot: string;
  readonly dataDir: string;
  readonly workspace: string;
  readonly documentsDirectory: string;
  readonly agentsDirectory: string;
  readonly sessionId: string;
  /** The store's internal conversation id the wire resolves `sessionId` to. */
  readonly conversationId: string;
  readonly workspaceId: string;
  readonly initialEntries: number;
}

type FixtureRoots = Pick<
  PreparedFixture,
  "fixtureId" | "dataDir" | "workspace" | "documentsDirectory" | "agentsDirectory"
>;

/** Reopen exactly the same isolated model/configuration for retention or the page lane. */
export function fixtureHostOptions(fixture: FixtureRoots): TestHostOptions {
  return {
    dataDir: fixture.dataDir,
    workspace: fixture.workspace,
    documentsDirectory: fixture.documentsDirectory,
    skillRoots: {
      userAgentsHome: fixture.agentsDirectory,
      dataDirSkillsDir: join(fixture.dataDir, "skills"),
    },
    instructionRoots: {
      dataAgentsDir: fixture.dataDir,
      userAgentsHome: fixture.agentsDirectory,
    },
    telemetry: { durable: false, ai: false },
    sessionStorage: { compression: "zstd" },
    contextWindow: MODEL.contextWindow,
    tokensPerSecond: STREAM_TOKENS_PER_SECOND,
    reply: (prompt) => scriptedFixtureReply(fixture.fixtureId, prompt),
  };
}

/** Accept only the exact validated frame-v1 prompt, not a marker found in arbitrary text. */
export function scriptedFixtureReply(id: BrowserFixtureId, prompt: string): string {
  const match = /^Reply with the marker frame-v1:([^:]+):turn-([1-9][0-9]*)\.$/.exec(prompt);
  const turn = Number(match?.[2]);
  if (
    match?.[1] !== id ||
    !Number.isSafeInteger(turn) ||
    turn < 1 ||
    prompt !== turnPrompt(id, turn)
  ) {
    throw new Error(`fixture ${id}: unexpected scripted prompt`);
  }
  return turnReply(id, turn);
}

export function finalSeededAnswer(id: BrowserFixtureId): string {
  switch (id) {
    case "entries-1k":
      return "answer 499";
    case "entries-3k":
      return "answer 1499";
    case "entries-6k":
    case "window-100":
      return "answer 2999";
    default:
      return assertNever(id);
  }
}
function assertNever(value: never): never {
  throw new Error(`unsupported fixture ${String(value)}`);
}

/** Bootstrap owns documents/registry; this function only adds the empty target's transcript. */
export async function prepareFixture(
  runRoot: string,
  fixtureId: BrowserFixtureId,
  ports: PrepareFixturePorts = {},
): Promise<PreparedFixture> {
  let operation = "validate-root";
  let path = runRoot;
  try {
    if (!isBrowserFixture(fixtureId)) throw new Error(`unsupported fixture ${String(fixtureId)}`);
    const info = await lstat(runRoot);
    if (!info.isDirectory() || info.isSymbolicLink() || (await readdir(runRoot)).length !== 0) {
      throw new Error("runRoot must be a fresh empty lane-owned directory");
    }
    const canonicalRoot = await realpath(runRoot);
    const roots = {
      fixtureId,
      dataDir: join(canonicalRoot, "data"),
      workspace: join(canonicalRoot, "workspace"),
      documentsDirectory: join(canonicalRoot, "documents"),
      agentsDirectory: join(canonicalRoot, "agents"),
    };
    operation = "create-roots";
    for (const directory of [
      roots.dataDir,
      roots.workspace,
      roots.documentsDirectory,
      roots.agentsDirectory,
    ]) {
      path = directory;
      await mkdir(directory);
    }
    path = roots.dataDir;
    operation = "bootstrap-open";
    const bootstrap = await openTestHost(fixtureHostOptions(roots));
    let sessionId: string;
    let workspaceId: string;
    try {
      operation = "bootstrap-settings";
      await bootstrap.updateSettings({ general: { providerTitles: false } });
      operation = "bootstrap-workspace";
      const [workspace] = (await bootstrap.listWorkspaces()).workspaces;
      if (workspace === undefined) throw new Error("bootstrap has no registered workspace");
      workspaceId = workspace.workspaceId;
      operation = "bootstrap-create-session";
      sessionId = await bootstrap.createSession(workspaceId);
    } finally {
      await bootstrap.close();
    }
    operation = "storage-open";
    const config = sessionStorageConfig(roots.dataDir, {}, { compression: "zstd" });
    const storage =
      ports.openStorage === undefined
        ? await SessionJournalStorage.open(config, BACKGROUND_CONTEXT)
        : await ports.openStorage(config, BACKGROUND_CONTEXT);
    let initialEntries: number;
    try {
      operation = "resolve-conversation";
      const internal = storage.conversationIdFor(sessionId);
      if (internal === undefined) throw new Error(`missing target session ${sessionId}`);
      const target = conversationId(internal);
      const scan = async (
        verify?: (entry: EntryWrite["value"], index: number) => void,
      ): Promise<number> => {
        let cursor: Parameters<SessionJournalStorage["scanEntries"]>[2] = undefined;
        let count = 0;
        for (;;) {
          const page = await storage.scanEntries(
            { conversationId: target, order: "ascending" },
            500,
            cursor,
            BACKGROUND_CONTEXT,
          );
          for (const entry of page.items) {
            verify?.(entry, count);
            count += 1;
          }
          if (page.next === undefined) return count;
          cursor = page.next;
        }
      };
      operation = "check-empty-transcript";
      if ((await scan()) !== 0) throw new Error("bootstrap target transcript is not empty");
      const entries = fixtureEntries(fixtureId);
      const writes: EntryWrite[] = [];
      operation = "mint-entries";
      for (const entry of entries) {
        // The trusted pure builder's public PresenterEntry type is intentionally wider
        // than Durable's message union; storage receives the identical detached messages.
        if (entry.model === undefined) throw new Error("seed entry has no model messages");
        const model = structuredClone(entry.model) as NonNullable<EntryWrite["value"]["model"]>;
        writes.push({
          type: "entry",
          value: {
            id: await storage.mintId<EntryId>(),
            conversationId: target,
            kind: entry.kind,
            model,
          },
        });
      }
      operation = "commit-transcript";
      const result = await storage.commit([writes], () => {}, BACKGROUND_CONTEXT);
      if (result.kind !== "stored" || result.stored !== 1) {
        throw new Error(`seed batch refused (stored ${String(result.stored)} of 1)`, {
          cause: result.kind === "refused" ? result.refused : undefined,
        });
      }
      operation = "verify-transcript";
      initialEntries = await scan((entry, index) => {
        const expected = entries[index];
        if (
          expected === undefined ||
          entry.kind !== expected.kind ||
          JSON.stringify(entry.model) !== JSON.stringify(expected.model)
        ) {
          throw new Error(`seed transcript differs at ordinal ${String(index + 1)}`);
        }
      });
      if (initialEntries !== entries.length) throw new Error("seed transcript count differs");
      return {
        ...roots,
        runRoot: canonicalRoot,
        sessionId,
        workspaceId,
        conversationId: String(internal),
        initialEntries,
      };
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  } catch (cause) {
    throw new PerfError(
      "PERF_SEED_FAILED",
      operation,
      `fixture ${fixtureId}: ${operation} failed`,
      { path, cause },
    );
  }
}
