import type { ToolRowState } from "@durable-agents/contracts";
import { asRecord } from "./record.js";
import { controlDetails, type DetailCardModel } from "./tool-row-details.js";

export type ActivitySection = {
  readonly label: string;
  readonly text: string;
  readonly locator?: string | undefined;
};

/** A self-contained receipt: context first, recorded content second, technical ids last. */
export type ToolActivityView = {
  readonly kind: "message" | "wait" | "job" | "memory";
  readonly card: DetailCardModel;
  readonly sections: readonly ActivitySection[];
  readonly output?: string | undefined;
  readonly metadata: DetailCardModel["fields"];
  readonly usage?: { readonly used: number; readonly cap: number } | undefined;
};

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function stateCard(title: string, state: ToolRowState, absent: string): DetailCardModel {
  const badge =
    state === "preparing" || state === "running"
      ? { label: "In progress", tone: "business" as const }
      : state === "error"
        ? { label: "Failed", tone: "error" as const }
        : state === "stopped"
          ? { label: "Stopped", tone: "neutral" as const }
          : { label: "Result unavailable", tone: "neutral" as const };
  return { title, badge, fields: [], note: state === "ok" ? absent : undefined };
}

export function toolActivityView(
  args: Parameters<typeof decodeActivityView>[0],
): ToolActivityView | null {
  const view = decodeActivityView(args);
  if (view === null) return null;
  const callNotice =
    args.rowState === "error"
      ? "Call failed."
      : args.rowState === "stopped"
        ? "Call stopped."
        : undefined;
  if (callNotice === undefined && !args.failureMessage) return view;
  const notes = [
    ...new Set(
      [view.card.note, callNotice, args.failureMessage].filter(
        (note): note is string => typeof note === "string" && note !== "",
      ),
    ),
  ];
  return {
    ...view,
    card: {
      ...view.card,
      ...(args.rowState === "error"
        ? { badge: { label: "Failed", tone: "error" as const } }
        : args.rowState === "stopped"
          ? { badge: { label: "Stopped", tone: "neutral" as const } }
          : {}),
      note: notes.join(" "),
    },
  };
}

function decodeActivityView({
  name,
  input,
  resolved,
  rowState,
  failureMessage,
  emptyText,
}: {
  readonly name: string;
  readonly input: unknown;
  readonly resolved: unknown;
  readonly rowState: ToolRowState;
  readonly failureMessage?: string | null | undefined;
  readonly emptyText?: string | undefined;
}): ToolActivityView | null {
  const args = asRecord(input);
  if (args === undefined) return null;
  const result = asRecord(resolved);
  const absent =
    emptyText === "Completed — no output" || emptyText === undefined
      ? "No result was recorded for this call."
      : emptyText;
  const legacyText = typeof resolved === "string" ? resolved : undefined;
  const fallback = (title: string) => ({
    ...stateCard(title, rowState, absent),
    ...(rowState === "ok" && legacyText !== undefined
      ? { badge: { label: "Recorded result", tone: "neutral" as const }, note: undefined }
      : {}),
    ...(failureMessage ? { note: failureMessage } : {}),
  });
  if (name === "send_message") {
    const target = text(args.agent_id);
    const message = text(args.message);
    if (target === undefined || message === undefined) return null;
    const id = text(result?.messageId);
    if (resolved !== undefined && legacyText === undefined && id === undefined) return null;
    const receipt = id !== undefined && rowState !== "error" && rowState !== "stopped";
    return {
      kind: "message",
      card: receipt
        ? {
            title: `Message to ${target}`,
            badge: { label: "Sent", tone: "success" },
            fields: [],
            note: "Accepted for delivery; this is not the agent’s reply.",
          }
        : fallback(`Message to ${target}`),
      sections: [
        { label: "Message", text: message },
        ...(legacyText === undefined ? [] : [{ label: "Recorded result", text: legacyText }]),
      ],
      metadata: id === undefined ? [] : [{ label: "Message id", value: id }],
    };
  }
  if (name === "wait_agent") {
    const target = text(args.agent_id);
    if (target === undefined) return null;
    const decoded = controlDetails(name, resolved);
    if (resolved !== undefined && legacyText === undefined && decoded === null) return null;
    const timeout = number(args.timeout_ms);
    const response = text(result?.output);
    const agentId = text(result?.id);
    return {
      kind: "wait",
      card:
        decoded === null
          ? fallback(`Waiting for ${target}`)
          : {
              ...decoded,
              title: text(result?.label) ?? target,
              fields: decoded.fields.filter(
                (field) => field.label !== "Agent" && field.label !== "Agent id",
              ),
              lines: undefined,
            },
      sections:
        response !== undefined
          ? [{ label: "Agent response", text: response }]
          : legacyText !== undefined
            ? [{ label: "Recorded result", text: legacyText }]
            : [],
      metadata: [
        { label: "Target", value: target },
        ...(agentId === undefined ? [] : [{ label: "Agent id", value: agentId }]),
        ...(timeout === undefined ? [] : [{ label: "Wait limit", value: `${timeout / 1000}s` }]),
      ],
    };
  }
  if (name === "job_output") {
    const id = text(args.id);
    if (id === undefined) return null;
    const decoded = controlDetails(name, resolved);
    if (resolved !== undefined && legacyText === undefined && decoded === null) return null;
    const output = typeof result?.text === "string" ? result.text : legacyText;
    const kind = text(result?.kind);
    const fullOutputPath = text(result?.fullOutputPath);
    // The producer's own frame states one qualifier beside the status: the terminal
    // result once it settled, else the live detail, then the producer's progress line.
    // Those are `result`, `detail` and `progress` on the committed details; the card
    // must state the same thing instead of losing them to its `text`-only body.
    const terminal = text(result?.result);
    const liveDetail = text(result?.detail);
    const progress = text(result?.progress);
    const qualifier = [terminal ?? liveDetail, progress].filter(
      (part, index, parts): part is string =>
        typeof part === "string" && parts.indexOf(part) === index,
    );
    const note = [...qualifier, ...(decoded?.note === undefined ? [] : [decoded.note])].join(" · ");
    return {
      kind: "job",
      card:
        decoded === null
          ? fallback("Job output")
          : {
              ...decoded,
              title: text(result?.label) ?? "Job output",
              fields: decoded.fields.filter((field) => field.label === "Duration"),
              lines: undefined,
              ...(note === "" ? {} : { note }),
            },
      sections: [],
      output,
      metadata: [
        { label: "Job", value: id },
        ...(kind === undefined ? [] : [{ label: "Kind", value: kind }]),
        ...(fullOutputPath === undefined ? [] : [{ label: "Full output", value: fullOutputPath }]),
      ],
    };
  }
  if (name !== "memory") return null;
  const store = text(args.store);
  if (store === undefined) return null;
  const operations = args.operations;
  if (operations !== undefined && !Array.isArray(operations)) return null;
  const sections: ActivitySection[] = [];
  for (const item of operations ?? []) {
    const op = asRecord(item);
    if (op === undefined) return null;
    if (op.kind === "add" && typeof op.entry === "string") {
      sections.push({ label: "Add entry", text: op.entry });
    } else if (
      op.kind === "replace" &&
      typeof op.substring === "string" &&
      typeof op.content === "string"
    ) {
      sections.push({ label: "Replace entry", text: op.content, locator: op.substring });
    } else if (op.kind === "remove" && typeof op.substring === "string") {
      sections.push({ label: "Remove entry", text: op.substring });
    } else return null;
  }
  const used = number(result?.usedChars);
  const cap = number(result?.capChars);
  const applied = number(result?.operationsApplied);
  const listing = sections.length === 0;
  const entries = result?.entries;
  const entriesDecoded =
    Array.isArray(entries) && entries.every((entry): entry is string => typeof entry === "string");
  if (listing && entriesDecoded) {
    sections.push(...entries.map((entry, index) => ({ label: `Entry ${index + 1}`, text: entry })));
  }
  const recorded = used !== undefined && cap !== undefined && applied !== undefined;
  if (resolved !== undefined && legacyText === undefined && !recorded) return null;
  return {
    kind: "memory",
    card: recorded
      ? {
          title: store,
          subtitle: listing
            ? "Memory snapshot"
            : `${applied} ${applied === 1 ? "operation" : "operations"} applied`,
          badge: { label: listing ? "Read" : "Updated", tone: listing ? "neutral" : "success" },
          fields: [],
          note:
            listing && !entriesDecoded
              ? "Snapshot contents were not recorded."
              : listing && sections.length === 0
                ? "This memory store is empty."
                : undefined,
        }
      : fallback(store),
    sections: [
      ...sections,
      ...(legacyText === undefined ? [] : [{ label: "Recorded result", text: legacyText }]),
    ],
    metadata: [],
    ...(used === undefined || cap === undefined || cap <= 0 ? {} : { usage: { used, cap } }),
  };
}
