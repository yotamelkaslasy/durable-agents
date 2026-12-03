/** Versioned synthetic inputs; no printing, storage, clock or process ownership. */
import {
  earlierPageStartId,
  tailPageStartId,
  type PresenterEntry,
} from "../packages/host-session-view/src/index.js";

export const FIXTURE_VERSION = "frame-v1";
export const BROWSER_FIXTURES = ["entries-1k", "entries-3k", "entries-6k", "window-100"] as const;
export type BrowserFixtureId = (typeof BROWSER_FIXTURES)[number];
export type FixtureId = BrowserFixtureId | "tool-5mib";
export const STREAM_TOKENS_PER_SECOND = 50;
export const DIFF_SUFFIX = " [frame-v1 diff]";

/** The same mock route the presenter tests use. */
export const MODEL = {
  provider: "mock",
  modelId: "mock-1",
  name: "Mock",
  contextWindow: 1_000_000,
};
export const THINKING = { thinkingLevel: "off" as const, thinkingLevels: ["off" as const] };
export const CWD = "/perf/workspace";
/** 28 KB, roughly the sweep's measured 25–34 KB prompt snapshot. */
const BIG_PROMPT = "system prompt section. ".repeat(1_200);
const TOOLS = [
  { name: "read", description: "Read a workspace file", parameters: { type: "object" } },
  { name: "write", description: "Write a workspace file", parameters: { type: "object" } },
  { name: "bash", description: "Run a command", parameters: { type: "object" } },
];

export function usage() {
  return {
    input: 10,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 11,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
  };
}

/** Build a committed log with one prompt version and a requested pair count. */
export function committedLog(pairs: number): PresenterEntry[] {
  const entries: PresenterEntry[] = [
    {
      id: 1,
      kind: "pi.system",
      model: [
        {
          role: "system",
          content: "",
          sections: { prompt: BIG_PROMPT },
          toolsAdded: TOOLS,
          timestamp: 1,
        },
      ],
    },
  ];
  let id = 2;
  for (let turn = 0; turn < pairs; turn += 1) {
    entries.push({
      id,
      kind: "pi.user",
      model: [{ role: "user", content: `question ${String(turn)}`, timestamp: id }],
    });
    id += 1;
    entries.push({
      id,
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "text", text: `answer ${String(turn)}` }],
          stopReason: "stop",
          timestamp: id,
          usage: usage(),
        },
      ],
    });
    id += 1;
  }
  return entries;
}

export function isBrowserFixture(value: string): value is BrowserFixtureId {
  return BROWSER_FIXTURES.some((id) => id === value);
}

export function fixtureEntries(id: BrowserFixtureId): PresenterEntry[] {
  switch (id) {
    case "entries-1k":
      return committedLog(500);
    case "entries-3k":
      return committedLog(1500);
    case "entries-6k":
    case "window-100":
      return committedLog(3000);
    default:
      throw new RangeError("unsupported frame-v1 fixture: " + String(id));
  }
}

/** Uses real page boundaries until the host's 100-turn cap answers unchanged. */
export function fixtureStart(
  id: BrowserFixtureId,
  entries: readonly PresenterEntry[],
): string | undefined {
  if (id !== "window-100") return undefined;
  let start = tailPageStartId(entries);
  if (start === undefined) throw new RangeError("window-100 requires a tail page");
  for (;;) {
    const next = earlierPageStartId(entries, start);
    if (next === start) return start;
    if (next === undefined) throw new RangeError("window-100 failed to reach the 100-turn cap");
    start = next;
  }
}

export function turnMarker(id: BrowserFixtureId, turn: number): string {
  if (!isBrowserFixture(id) || !Number.isSafeInteger(turn) || turn < 1) {
    throw new RangeError("frame-v1 requires a browser fixture and one-based safe-integer turn");
  }
  return FIXTURE_VERSION + ":" + id + ":turn-" + String(turn);
}
export function turnPrompt(id: BrowserFixtureId, turn: number): string {
  return "Reply with the marker " + turnMarker(id, turn) + ".";
}
export function turnReply(id: BrowserFixtureId, turn: number): string {
  return "Measured reply " + turnMarker(id, turn) + ".";
}

/** A fresh successor; only the final assistant's text differs, never its identity/time/usage. */
export function diffSuccessor(entries: readonly PresenterEntry[]): PresenterEntry[] {
  const next = structuredClone(entries);
  const last = next.at(-1);
  if (last?.kind !== "pi.assistant" || last.model?.length !== 1) {
    throw new RangeError("frame-v1 diff requires a final assistant entry");
  }
  const message = last.model[0];
  if (
    message?.role !== "assistant" ||
    !Array.isArray(message.content) ||
    message.content.length !== 1
  ) {
    throw new RangeError("frame-v1 diff requires one assistant text block");
  }
  const block = message.content[0];
  if (block?.type !== "text") throw new RangeError("frame-v1 diff requires text");
  return next.map((entry, index) =>
    index !== next.length - 1
      ? entry
      : {
          ...entry,
          model: [{ ...message, content: [{ ...block, text: block.text + DIFF_SUFFIX }] }],
        },
  );
}

export function rawToolInput(): string {
  return "x".repeat(5 * 1024 * 1024);
}
