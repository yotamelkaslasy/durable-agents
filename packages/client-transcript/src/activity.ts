/**
 * The process vocabulary: how one tool call reads as a category, how a run of
 * them reads as one activity, and the words a header prints for it.
 *
 * Ported from the reference `utils/transcript-activity.ts` and re-keyed for this
 * host's whole tool surface: Pi's coding tools, the workspace's search family, the
 * six `terminal_*` tools, Code Mode, the plan and goal documents, the two decision
 * tools and the delegation family (`chat-tool-call-row.tsx` owns the same names for
 * its rows). `activity.test.ts` pins the roster, so a tool that joins the host
 * surface adds its name there and — unless it truly reads as other tools — one row
 * to `CATEGORY_BY_TOOL`, where a name with no truer word stays absent.
 */

export type ProcessCategory =
  | "read"
  | "search"
  | "write"
  | "edit"
  | "commands"
  | "code"
  | "subagents"
  | "plan"
  | "questions"
  | "tools";

const PROCESS_CATEGORY_ORDER: readonly ProcessCategory[] = [
  "read",
  "search",
  "write",
  "edit",
  "commands",
  "code",
  "subagents",
  "plan",
  "questions",
  "tools",
];

/**
 * Recorded tool name → category, over upstream's table
 * (`conversation-nodes/README.md:265-281`). Classification reads the recorded name
 * exactly: no case folding, no namespace stripping, no argument inference.
 */
const CATEGORY_BY_TOOL: Record<string, ProcessCategory> = {
  // Pi's coding tools (`@earendil-works/pi-durable/tools`). `powershell` is the
  // Windows shell the same module adds through `createPowerShellTool()`, which this
  // host never calls; upstream maps its own `pwsh` to the command family, so a
  // Windows host reads it the same way.
  read: "read",
  write: "write",
  edit: "edit",
  bash: "commands",
  powershell: "commands",
  // The workspace's read-only search family (`host-tools/src/search.ts`): upstream's
  // `glob` and `grep`, plus the path-only listing.
  list_files: "search",
  glob_files: "search",
  grep_files: "search",
  // Upstream sends a name with the `_inspect` suffix to search; code navigation is the
  // same act, and the tool row already draws `lsp` as a search-kind card.
  lsp: "search",
  // One artifact page, one SKILL.md body and one fetched page: each call reads a
  // document. The host has no separate web category; the fetch is the read.
  read_tool_output: "read",
  skill: "read",
  web_fetch: "read",
  // A background command's output is a read; stopping that command is the command family
  // (as `terminal_signal` is, by upstream's prefix rule).
  job_output: "read",
  job_kill: "commands",
  // The plan document family, upstream's own plan row, plus this host's verified exit:
  // its past tense is already "Proposed a plan".
  todo_write: "plan",
  create_goal: "plan",
  update_goal: "plan",
  get_goal: "plan",
  exit_plan_mode: "plan",
  // Upstream's question row.
  ask_user_question: "questions",
  // Code Mode's host-side tool, the producer for upstream's `run_code`.
  codemode: "code",
  // The six terminal tools, by upstream's `terminal_` prefix rule.
  terminal_open: "commands",
  terminal_send: "commands",
  terminal_read: "commands",
  terminal_signal: "commands",
  terminal_close: "commands",
  terminal_list: "commands",
  // The delegation family. The two providers also match the prefix rule below; the four
  // control tools are named by their action, so they take a row.
  subagent: "subagents",
  subagent_fork: "subagents",
  send_message: "subagents",
  interrupt_agent: "subagents",
  list_agents: "subagents",
  wait_agent: "subagents",
};

/** Closed-group category labels: noun phrases without counts. */
const CATEGORY_LABEL: Record<ProcessCategory, string> = {
  read: "Reads",
  search: "Searches",
  write: "Writes",
  edit: "Edits",
  commands: "Commands",
  code: "Code runs",
  subagents: "Subagents",
  plan: "Plan updates",
  questions: "Questions",
  tools: "Other tools",
};

const CATEGORY_VERB: Record<ProcessCategory, string> = {
  read: "Reading",
  search: "Searching",
  write: "Writing",
  edit: "Editing",
  commands: "Running",
  code: "Running code",
  subagents: "Delegating",
  plan: "Planning",
  questions: "Asking",
  tools: "Working",
};

export function classifyProcessCategory(toolName: string | null | undefined): ProcessCategory {
  if (!toolName) return "tools";
  // Upstream keys its subagent activity off the delegation family rather than one name
  // (`ui-chat/src/client/conversation-nodes/process-activity.ts:18`:
  // `name === 'subagent' || name.startsWith('subagent_')`), so the fork and any later
  // control tool join the same activity instead of reading as other tools.
  if (toolName === "subagent" || toolName.startsWith("subagent_")) return "subagents";
  return CATEGORY_BY_TOOL[toolName] ?? "tools";
}

export type ProcessCall = {
  callId: string;
  category: ProcessCategory;
  failed?: boolean;
  running?: boolean;
  startedAt?: number | null;
  detail?: string | null;
};

type ProcessActivityCount = { category: ProcessCategory; count: number };

export type ProcessActivity = {
  calls: number;
  failed: number;
  counts: readonly ProcessActivityCount[];
  live: { category: ProcessCategory; detail: string | null } | null;
  running: boolean;
};

export function summarizeProcess(calls: readonly ProcessCall[]): ProcessActivity {
  const byId = new Map<string, ProcessCall>();
  let live: ProcessCall | null = null;
  for (const call of calls) {
    const existing = byId.get(call.callId);
    if (existing === undefined) {
      byId.set(call.callId, call);
    } else {
      byId.set(call.callId, {
        ...existing,
        failed: existing.failed === true || call.failed === true,
        running: existing.running === true || call.running === true,
      });
    }
    if (call.running === true) {
      const started = call.startedAt ?? null;
      const best = live?.startedAt ?? null;
      if (live === null || (started !== null && (best === null || started > best))) live = call;
    }
  }

  const counts = new Map<ProcessCategory, number>();
  let failed = 0;
  let running = false;
  for (const call of byId.values()) {
    counts.set(call.category, (counts.get(call.category) ?? 0) + 1);
    if (call.failed === true) failed += 1;
    if (call.running === true) running = true;
  }

  const ranked = [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort(
      (a, b) =>
        b.count - a.count ||
        PROCESS_CATEGORY_ORDER.indexOf(a.category) - PROCESS_CATEGORY_ORDER.indexOf(b.category),
    );

  const liveCall: ProcessCall | null = live;
  return {
    calls: byId.size,
    failed,
    counts: ranked,
    live:
      liveCall === null ? null : { category: liveCall.category, detail: liveCall.detail ?? null },
    running,
  };
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/**
 * The closed-group title vocabulary. This product has no locale seat, so the seat
 * carries English defaults and a caller may inject its own — including
 * `sharedPrefix`, whose elision is a no-op while the prefix is empty.
 */
export type ActivityTitleSeat = {
  emptyLabel: string;
  sharedPrefix: string;
  joinTwo: (first: string, second: string) => string;
  comma: string;
  more: (title: string) => string;
};

const ENGLISH_ACTIVITY_TITLE_SEAT: ActivityTitleSeat = {
  emptyLabel: "Reasoning",
  sharedPrefix: "",
  joinTwo: (first, second) => `${first} and ${second}`,
  comma: ", ",
  more: (title) => `${title} etc.`,
};

/**
 * A closed group's title: three ranked category labels at most, without counts, the
 * first as written and the rest lowercased, joined by the seat.
 */
export function closedActivityTitle(
  activity: ProcessActivity,
  seat: ActivityTitleSeat = ENGLISH_ACTIVITY_TITLE_SEAT,
): string {
  const labels = activity.counts.slice(0, 3).map((entry) => CATEGORY_LABEL[entry.category]);
  const first = labels[0];
  if (first === undefined) return seat.emptyLabel;
  const continuation = (label: string): string => label.charAt(0).toLowerCase() + label.slice(1);
  const second = labels[1];
  if (second === undefined) return first;
  if (labels.length === 2) {
    const shared =
      seat.sharedPrefix !== "" &&
      first.startsWith(seat.sharedPrefix) &&
      second.startsWith(seat.sharedPrefix);
    return seat.joinTwo(
      first,
      continuation(shared ? second.slice(seat.sharedPrefix.length) : second),
    );
  }
  const title = [first, ...labels.slice(1).map(continuation)].join(seat.comma);
  return activity.counts.length > labels.length ? seat.more(title) : title;
}

/**
 * A running group's title. `includeDetail` is the mode's `liveProcessDetail` seat:
 * Compact names the category verb alone, Standard and Detailed carry the live
 * command/path/query (reference `ChatGroupSeat.tsx:110-115`).
 */
export function runningActivityTitle(activity: ProcessActivity, includeDetail = true): string {
  const live = activity.live;
  if (live === null) return "Working";
  const verb = CATEGORY_VERB[live.category];
  return includeDetail && live.detail ? `${verb} ${live.detail}` : verb;
}

export function activityTitle(activity: ProcessActivity, includeDetail = true): string {
  return activity.running
    ? runningActivityTitle(activity, includeDetail)
    : closedActivityTitle(activity);
}

export type TurnProcessOutcome = "completed" | "stopped" | "failed";

/**
 * Upstream's whole-Turn control sentence
 * (`locale.ts` `message.turnProcess.*`, `message.stopped`, `duration.*Unit`).
 * A recorded duration displays as at least one second, matching upstream's floor.
 */
export function turnProcessLabel(outcome: TurnProcessOutcome, ranMs?: number): string {
  if (outcome === "stopped") return "Stopped";
  if (outcome === "failed") return "Failed";
  if (ranMs === undefined) return "Completed";
  return `Completed in ${formatRunDuration(ranMs)}`;
}

function formatRunDuration(ms: number): string {
  const total = Math.max(1, Math.floor(Math.max(0, ms) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = total % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h `);
  if (total >= 60) parts.push(`${minutes}m `);
  parts.push(`${seconds}s`);
  return parts.join("");
}

/**
 * The header's second segment. Calls win: `N calls`, then the invariant adjective
 * `· N failed` (never a pluralized adjective). A group with no calls is a reasoning
 * run, whose title already says `Reasoning`, so its meta is the step count the caller
 * owns; with no step count there is no second segment at all.
 */
export function activityMeta(activity: ProcessActivity, steps?: number): string {
  if (activity.calls === 0) return steps === undefined ? "" : plural(steps, "step");
  const base = plural(activity.calls, "call");
  return activity.failed > 0 ? `${base} · ${activity.failed} failed` : base;
}

export function mergeActivities(activities: readonly ProcessActivity[]): ProcessActivity {
  const counts = new Map<ProcessCategory, number>();
  let calls = 0;
  let failed = 0;
  let running = false;
  let live: ProcessActivity["live"] = null;
  for (const activity of activities) {
    calls += activity.calls;
    failed += activity.failed;
    running = running || activity.running;
    for (const entry of activity.counts) {
      counts.set(entry.category, (counts.get(entry.category) ?? 0) + entry.count);
    }
    if (activity.live !== null) live = activity.live;
  }
  return {
    calls,
    failed,
    counts: [...counts.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort(
        (a, b) =>
          b.count - a.count ||
          PROCESS_CATEGORY_ORDER.indexOf(a.category) - PROCESS_CATEGORY_ORDER.indexOf(b.category),
      ),
    live,
    running,
  };
}

const DETAIL_FIELDS = [
  "title",
  "description",
  "objective",
  "task",
  "question",
  "prompt",
  "pattern",
  "path",
  // The same two facts under the names other tools use for them: `lsp` says `file_path`
  // where Pi's file tools say `path`, and a multi-query tool says `queries`.
  "file_path",
  "query",
  "queries",
] as const;

const LIVE_DETAIL_MAX_GRAPHEMES = 160;

const graphemeSegmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter() : null;

export function truncateGraphemes(text: string, max: number = LIVE_DETAIL_MAX_GRAPHEMES): string {
  if (graphemeSegmenter) {
    let out = "";
    let count = 0;
    for (const { segment } of graphemeSegmenter.segment(text)) {
      if (count >= max) return `${out}…`;
      out += segment;
      count += 1;
    }
    return out;
  }
  const points = Array.from(text);
  return points.length > max ? `${points.slice(0, max).join("")}…` : text;
}

/**
 * One ladder field as a detail line: a string as written, or the string members of an
 * array joined with `, ` (upstream joins its `queries` the same way), whitespace
 * collapsed and cut at 160 grapheme clusters.
 */
function normalizedDetail(value: unknown): string | null {
  const text = typeof value === "string" ? value : joinedStrings(value);
  if (text === null) return null;
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed ? truncateGraphemes(collapsed) : null;
}

/** An array field's string members, blank entries dropped, joined with `, `. */
function joinedStrings(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const members: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed) members.push(trimmed);
  }
  return members.length === 0 ? null : members.join(", ");
}

/**
 * The reference reads a shell command through `tool-call-part.ts`, which this repo
 * has no counterpart for: this host's `bash` call carries `{ command }`, so the
 * fallback parses the arguments JSON and reads that one field.
 */
function commandFromInput(input: unknown): string | null {
  const raw = typeof input === "string" ? tryParse(input) : input;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const command = (raw as Record<string, unknown>).command;
  return typeof command === "string" && command.trim() !== "" ? command.trim() : null;
}

export function liveDetailFromArguments(input: unknown, fallback?: unknown): string | null {
  const raw = typeof input === "string" ? tryParse(input) : input;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    for (const field of DETAIL_FIELDS) {
      const detail = normalizedDetail(record[field]);
      if (detail) return detail;
    }
  }
  const command = commandFromInput(input) ?? commandFromInput(fallback);
  return command ? truncateGraphemes(command.replace(/\s+/g, " ")) : null;
}

function tryParse(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}
