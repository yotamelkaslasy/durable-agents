import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import type { SessionView } from "@durable-agents/contracts";
import { conversationId } from "@durable-agents/host-session";
import {
  decompressZstdFrames,
  openSessionStorage,
  sessionStorageConfig,
} from "@durable-agents/host-storage";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type Op, applyImmutable } from "@earendil-works/chord/delta";

import type { Host } from "../host.js";

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/** One git command in a temp fixture. No shell, and no test reads the user's own git config. */
export function runGit(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      args,
      {
        cwd,
        env: {
          ...process.env,
          GIT_OPTIONAL_LOCKS: "0",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_SYSTEM: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      },
      (error) => (error === null ? resolve() : reject(error)),
    );
  });
}

export async function waitUntil(
  label: string,
  ready: () => boolean | Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!(await ready())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

export async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "durable-agents-"));
  dirs.push(dir);
  return dir;
}

/** Every live journal under the store root: `sessions/<project>/<session>/session.v1.jsonl.zstd`. */
async function journalPaths(dataDir: string): Promise<string[]> {
  const root = join(dataDir, "sessions");
  const files: string[] = [];
  for (const project of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!project.isDirectory()) continue;
    for (const session of await readdir(join(root, project.name), { withFileTypes: true })) {
      if (!session.isDirectory()) continue;
      files.push(join(root, project.name, session.name, "session.v1.jsonl.zstd"));
    }
  }
  return files;
}

/**
 * The decoded text of every journal in the store: headers and commit lines.
 *
 * A journal is one independently decodable Zstandard frame per commit, so it must be read
 * frame by frame. A whole-buffer `zstdDecompressSync` returns only the header on Node
 * 22.19, the declared engines floor: concatenated-frame decoding is newer than that Node,
 * so the one call hid every commit from the assertions and waits below.
 */
export async function journalText(dataDir: string): Promise<string> {
  const parts: string[] = [];
  for (const file of await journalPaths(dataDir)) {
    const body = await readFile(file).catch(() => undefined);
    if (body === undefined) continue;
    parts.push(decompressZstdFrames(body).toString("utf8"));
  }
  return parts.join("\n");
}

/** One committed document write decoded from a store's plain-text journal lines. */
interface CommittedDocumentWrite {
  readonly kind: string;
  readonly value: Record<string, unknown> | undefined;
}

/**
 * Every committed document write in a store's journals, in commit order, with the
 * document state the write produced.
 *
 * The custom session store keeps a document change inline in its commit line, but the
 * change carries only the numeric document id and a base-or-delta content; the kind is
 * stated once by the `document.create` record for that id. Applying the deltas is how a
 * test names a durable document fact, instead of matching JSON text that an unrelated
 * record (a task's own `"state":{"status":"running"}`) also carries.
 */
async function committedDocumentWrites(dataDir: string): Promise<CommittedDocumentWrite[]> {
  const kinds = new Map<number, string>();
  const states = new Map<number, unknown>();
  const writes: CommittedDocumentWrite[] = [];
  for (const line of (await journalText(dataDir)).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(record) || record["type"] !== "commit" || !Array.isArray(record["writes"])) {
      continue;
    }
    for (const write of record["writes"] as readonly unknown[]) {
      if (!isRecord(write)) continue;
      const type = write["type"];
      if (type === "document.create" && isRecord(write["record"])) {
        const id = write["record"]["id"];
        const kind = write["record"]["kind"];
        if (typeof id !== "number" || typeof kind !== "string") continue;
        kinds.set(id, kind);
        const state = documentState(write["content"], undefined);
        states.set(id, state);
        writes.push({ kind, value: asRecord(state) });
        continue;
      }
      if (type !== "document.change") continue;
      const id = write["id"];
      if (typeof id !== "number") continue;
      const kind = kinds.get(id);
      if (kind === undefined) continue;
      const state = documentState(write["content"], states.get(id));
      states.set(id, state);
      writes.push({ kind, value: asRecord(state) });
    }
  }
  return writes;
}

/** The document state a write's content states, applied over the value it replaced. */
function documentState(content: unknown, current: unknown): unknown {
  if (!isRecord(content)) return current;
  if (content["kind"] === "delta") {
    const ops = content["ops"];
    if (!Array.isArray(ops)) return current;
    return applyImmutable(current, ops as readonly Op[]);
  }
  const value = content["value"];
  return isRecord(value) ? value : current;
}

/** A document state as a field-readable object; a scalar has no fields. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

/** Every status the durable `da.session-status` document committed, oldest first. */
export async function committedSessionStatuses(dataDir: string): Promise<string[]> {
  const statuses: string[] = [];
  for (const write of await committedDocumentWrites(dataDir)) {
    if (write.kind !== "da.session-status") continue;
    const status = write.value?.["status"];
    if (typeof status === "string") statuses.push(status);
  }
  return statuses;
}

/** Every bracket member the durable `da.turn-times` document wrote, in commit order. */
export async function committedTurnBrackets(
  dataDir: string,
): Promise<{ readonly entryId: string; readonly openedAt: unknown; readonly closedAt: unknown }[]> {
  const brackets: {
    readonly entryId: string;
    readonly openedAt: unknown;
    readonly closedAt: unknown;
  }[] = [];
  for (const write of await committedDocumentWrites(dataDir)) {
    if (write.kind !== "da.turn-times") continue;
    const map = write.value?.["brackets"];
    if (!isRecord(map)) continue;
    for (const [entryId, bracket] of Object.entries(map)) {
      if (!isRecord(bracket)) continue;
      brackets.push({ entryId, openedAt: bracket["openedAt"], closedAt: bracket["closedAt"] });
    }
  }
  return brackets;
}

/** Every state the durable `da.title` document committed, oldest first. */
export async function committedTitleDocuments(dataDir: string): Promise<Record<string, unknown>[]> {
  const titles: Record<string, unknown>[] = [];
  for (const write of await committedDocumentWrites(dataDir)) {
    if (write.kind !== "da.title" || write.value === undefined) continue;
    titles.push(write.value);
  }
  return titles;
}

/** Every state the durable `da.title-request` document committed, oldest first. */
export async function committedTitleRequests(dataDir: string): Promise<Record<string, unknown>[]> {
  const requests: Record<string, unknown>[] = [];
  for (const write of await committedDocumentWrites(dataDir)) {
    if (write.kind !== "da.title-request" || write.value === undefined) continue;
    requests.push(write.value);
  }
  return requests;
}

/**
 * One session's committed `pi.agent` document value, read from a closed store.
 *
 * The harness resolves an absent thinking level through its own `off` fallback, so a test
 * that must prove this host's recorded fact reads the document rather than a view.
 */
export async function committedAgentValue(
  dataDir: string,
  sessionId: string,
): Promise<Record<string, unknown>> {
  return committedDocumentValue(dataDir, sessionId, "pi.agent");
}

/**
 * One session's committed `pi.usage` ledger value, read from a closed store.
 *
 * The scripted faux provider overwrites every response's `usage` with its own estimate,
 * so a test that must know what the ledger recorded reads the document; the document
 * state is `{ models, tools }`, keyed by `provider/modelId` and by tool name.
 */
export async function committedUsageValue(
  dataDir: string,
  sessionId: string,
): Promise<Record<string, unknown>> {
  return committedDocumentValue(dataDir, sessionId, "pi.usage");
}

/** One committed family document's value, named by its kind, from a closed store. */
async function committedDocumentValue(
  dataDir: string,
  sessionId: string,
  kind: string,
): Promise<Record<string, unknown>> {
  const storage = await openSessionStorage(
    sessionStorageConfig(dataDir, {}, { compression: "none" }),
    BACKGROUND_CONTEXT,
  );
  try {
    const numeric = storage.conversationIdFor(sessionId);
    assert.ok(numeric !== undefined, `session ${sessionId} has a durable conversation`);
    const record = await storage.findDocument(
      { kind, scope: { kind: "conversation", conversationId: conversationId(numeric) } },
      "current",
      BACKGROUND_CONTEXT,
    );
    assert.ok(record !== undefined, `session ${sessionId} has a committed ${kind} document`);
    const stored = await storage.document(record.id, "current", BACKGROUND_CONTEXT);
    assert.ok(stored !== undefined, `session ${sessionId}'s ${kind} document has a value`);
    return stored.value;
  } finally {
    await storage.close(BACKGROUND_CONTEXT);
  }
}

/** The first frame one open feed emits, then the feed is released. */
export function firstView(host: Host, sessionId: string): Promise<SessionView> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let release: (() => void) | undefined;
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for a session frame")),
      8_000,
    );
    const finish = (view: SessionView) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      release?.();
      resolve(view);
    };
    host.watchSession(sessionId, finish).then(
      (stop) => {
        release = stop;
        if (settled) stop();
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Wait for the child to exit, failing the test instead of hanging when it does not. */
export function waitForExit(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(
      () => reject(new Error("timed out waiting for the child process to exit")),
      8_000,
    );
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function waitForStdout(child: ReturnType<typeof spawn>, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${text}`)), 8_000);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.includes(text)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`child exited ${code} before ${text}`));
    });
  });
}

/**
 * Race a journal wait against the child's exit.
 *
 * A journal wait polls for a durable fact. If the child dies before committing it, the
 * fact never appears and the bare deadline reports only "timed out", hiding why it is
 * missing. Racing the exit names the status and the child's stderr instead.
 */
export function raceChildExit<T>(
  child: ReturnType<typeof spawn>,
  stderr: () => string,
  wait: Promise<T>,
): Promise<T> {
  let onExit: (() => void) | undefined;
  const exited = new Promise<never>((_resolve, reject) => {
    onExit = () => {
      const output = stderr();
      reject(
        new Error(
          `child exited (code ${String(child.exitCode)}, signal ${String(child.signalCode)}) before the journal fact was committed; stderr: ${output === "" ? "(empty)" : output}`,
        ),
      );
    };
    child.once("exit", onExit);
  });
  return Promise.race([wait, exited]).finally(() => {
    if (onExit !== undefined) child.off("exit", onExit);
  });
}

export async function waitForJournalText(dataDir: string, text: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    try {
      if ((await journalText(dataDir)).includes(text)) return;
    } catch {
      // The journal may be mid-append; the next poll reads it again.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${text} in a session journal under ${dataDir}`);
}

/**
 * Wait until the durable run-status document itself records `status`.
 *
 * A bare-substring wait is not enough: the generation task's own record carries
 * `"state":{"status":"running"}` and commits before the admission writes the status
 * document, so matching the raw journal text can sample a crash whose stored status never
 * left `idle`. The decoded document is the fact the reopened host actually reads.
 */
export async function waitForSessionStatus(dataDir: string, status: string): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    try {
      if ((await committedSessionStatuses(dataDir)).at(-1) === status) return;
    } catch {
      // The journal may be mid-append; the next poll reads it again.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for the durable run status "${status}" under ${dataDir}`);
}

/**
 * Wait until a journal commits an entry of `kind` carrying `content`: the append that makes
 * the message survive a crash.
 *
 * Waiting on the raw text alone is not enough. The generated title carries the same prompt
 * text, and that record commits before the run is admitted, so a kill sampled there would
 * land before the user entry exists.
 */
export async function waitForJournalEntry(
  dataDir: string,
  kind: string,
  content: string,
): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    try {
      const committed = (await journalText(dataDir))
        .split("\n")
        .some((line) => line.includes(`"kind":"${kind}"`) && line.includes(content));
      if (committed) return;
    } catch {
      // The journal may be mid-append; the next poll reads it again.
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for a committed ${kind} entry under ${dataDir}`);
}

/** One captured provider request as the mock model sees it: role, text and system sections. */
export interface CapturedRequestMessage {
  readonly role: string;
  readonly text: string;
  readonly sections?: Readonly<Record<string, string | null>>;
}

/** The text blocks of one model message's content, joined; non-text blocks are ignored. */
function textOfMessageContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      const candidate = block as { readonly type?: unknown; readonly text?: unknown };
      return candidate.type === "text" && typeof candidate.text === "string"
        ? [candidate.text]
        : [];
    })
    .join("");
}

/** Captures one scripted provider request for assertions on what the model actually read. */
export function captureRequestMessages(
  context:
    | {
        readonly messages: readonly {
          readonly role: string;
          readonly content: unknown;
          readonly sections?: Readonly<Record<string, string | null>>;
        }[];
      }
    | undefined,
): CapturedRequestMessage[] {
  return (context?.messages ?? []).map((message) => ({
    role: message.role,
    text: textOfMessageContent(message.content),
    ...(message.sections === undefined ? {} : { sections: message.sections }),
  }));
}

/** Poll the host's file references until the path appears or the deadline passes. */
export async function fileReferenceEventually(
  host: Host,
  query: string,
  path: string,
): Promise<void> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    const found = await host.listFileReferences(host.rootSessionId, query);
    if (found.some((candidate) => candidate.path === path)) return;
    if (Date.now() > deadline) throw new Error("file reference " + path + " never appeared");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

interface CommittedContextEntry {
  readonly id: string;
  readonly text: string;
  readonly data: Record<string, unknown> | undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The model-visible text of one committed entry's first message. */
function committedEntryText(entry: Record<string, unknown>): string {
  const model = entry["model"];
  if (!Array.isArray(model)) return "";
  const message = model[0];
  if (!isRecord(message)) return "";
  const content = message["content"];
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      isRecord(part) && part["type"] === "text" && typeof part["text"] === "string"
        ? [part["text"]]
        : [],
    )
    .join("");
}

/** The committed `da.context` entries a store holds, oldest first, decoded from its lines. */
export async function committedContextEntries(dataDir: string): Promise<CommittedContextEntry[]> {
  const entries: CommittedContextEntry[] = [];
  for (const line of (await journalText(dataDir)).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    let record: unknown;
    try {
      record = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(record) || record["type"] !== "commit" || !Array.isArray(record["writes"])) {
      continue;
    }
    for (const write of record["writes"]) {
      if (!isRecord(write) || write["type"] !== "entry") continue;
      const entry = write["value"];
      if (!isRecord(entry) || entry["kind"] !== "da.context") continue;
      entries.push({
        id: String(entry["id"]),
        text: committedEntryText(entry),
        data: isRecord(entry["data"]) ? entry["data"] : undefined,
      });
    }
  }
  return entries;
}
