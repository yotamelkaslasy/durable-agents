import type { JobOutputView, JobStatus, JobView } from "@durable-agents/contracts";
import type { StateDotState } from "@durable-agents/ui-primitives";
import { formatTurnClock } from "@durable-agents/client-transcript";

/**
 * The jobs popover's pure vocabulary: the upstream labels and status words the surface draws, the
 * display windows, the status/order derivations, and the list state types the popover, its row
 * and its state hook share. No React and no DOM.
 */

/** How long an armed stop waits for its confirming press (upstream `KILL_ARM_MS`). */
export const KILL_ARM_MS = 3_000;

/** How long a failed stop keeps its hint before the button resets (upstream `KILL_FAILED_MS`). */
export const KILL_FAILED_MS = 4_000;

/** How long the output panel's Copy control shows upstream's "Copied" before it resets. */
export const COPY_FEEDBACK_MS = 2_000;

/** Upstream `terminal.copy` / `terminal.copied`, the expanded panel's Copy control labels. */
export const COPY_LABEL = "Copy";
export const COPIED_LABEL = "Copied";

/** The expanded panel's wording for a live job that has printed nothing yet. */
export const NO_OUTPUT_YET = "No output yet.";

/** Upstream `terminal.noOutput`, the panel's wording for a settled job that retained nothing. */
export const NO_OUTPUT_RETAINED = "No output retained.";

/** The label before the complete-output spill files a trimmed ring named. */
export const FULL_OUTPUT_LABEL = "Full output:";

/** The display clock's step while the open list holds a live row. The roster itself never polls. */
export const TICK_MS = 1_000;

/** The portalled list's accessible name, upstream `list.aria`. */
export const LIST_LABEL = "Background jobs";

/** The live section's heading, upstream `section.live`. */
export const SECTION_LIVE = "Running";

/** The settled section's fold label, upstream `section.settledCount`. */
export function settledSectionLabel(count: number): string {
  return `Finished ${count}`;
}

/** The settled section's clear action, upstream `section.clear`. */
export const SECTION_CLEAR = "Clear";

/** A live row's disclosure name, upstream `row.expandAria`. */
export function rowExpandLabel(label: string): string {
  return `Show live output of ${label}`;
}

/** A live row's collapse name, upstream `row.collapseAria`. */
export function rowCollapseLabel(label: string): string {
  return `Hide live output of ${label}`;
}

/** The idle stop button's name, upstream `kill.stop`. */
export function killStopLabel(label: string): string {
  return `Stop task ${label}`;
}

/** The armed stop button's name/title, upstream `kill.confirm`. */
export const KILL_CONFIRM_LABEL = "Click again to confirm";

/** The armed stop button's visible widening label, upstream `kill.confirmAction`. */
export const KILL_CONFIRM_ACTION = "Confirm stop";

/** The failed stop button's name/title, upstream `kill.failed`. */
export const KILL_FAILED_LABEL = "Stop failed";

/** Upstream's settled status words (`locales.ts:66-70`); a killed job reads "cancelled". */
export const STATUS_WORDS: Record<JobStatus, string> = {
  running: "running",
  stopping: "stopping",
  completed: "completed",
  killed: "cancelled",
  failed: "failed",
};

/** Keyboard-reachable controls inside the list, in document order (upstream `FOCUSABLE`). */
export const FOCUSABLE = 'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

/** Stable empty roster, so a session with no jobs keeps one array identity (upstream `NO_JOBS`). */
export const NO_JOBS: readonly JobView[] = [];

/** Upstream's live set: a `stopping` job has not settled yet. */
export function isLiveJob(job: Pick<JobView, "status">): boolean {
  return job.status === "running" || job.status === "stopping";
}

/**
 * Whether the row offers its output disclosure (upstream `isObservable`, `JobListAction.tsx:78-80`):
 * every live job, whose output may still arrive, and a settled one whose ring still holds
 * bytes (`output.total > 0`). A settled job with an empty ring is a static line, not a control
 * that would open an empty panel.
 */
export function isObservable(job: Pick<JobView, "status" | "output">): boolean {
  return isLiveJob(job) || job.output.total > 0;
}

/** One coordinate read as the panel draws it: the retained chunks joined, oldest first. */
export function outputText(view: JobOutputView): string {
  return view.chunks.map((chunk) => chunk.text).join("");
}

/**
 * Whether a coordinate read starts past a lost head: the ring's oldest retained byte is above
 * zero (retention dropped the prefix), or the read itself came back lossy (the requested
 * offset was below `earliest`). The panel states upstream's gap notice in that case.
 */
export function hasOutputGap(view: JobOutputView): boolean {
  return view.earliest > 0 || view.lossy;
}

/** Upstream `output.gap` (`locales.ts:76`): the retained head was dropped before this window. */
export const GAP_NOTICE = "… earlier output dropped …";

/** One fact the expanded panel states about its job, already worded for display. */
type JobFact = {
  /** Stable rendering key, and the fact's `data-chat-jobs-fact` name. */
  readonly key: "id" | "origin" | "started" | "exit" | "output";
  readonly text: string;
  /** The hover title that spells out the shorthand a fact's text uses. */
  readonly title: string;
};

/**
 * A byte count as the facts read it: whole bytes below a kilobyte, one decimal place above.
 * The figure is the ring's total, not its retained window; retention trims the head, and the
 * panel's own gap notice says when it did.
 */
function formatOutputBytes(bytes: number): string {
  const scaled = (value: number): string => {
    const rounded = Math.round(value * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  };
  if (bytes < 1_000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${scaled(bytes / 1_000)} KB`;
  return `${scaled(bytes / 1_000_000)} MB`;
}

/** The instant behind a clock shorthand, for the fact's hover title. */
function fullClock(epochMs: number): string {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(epochMs));
}

/**
 * The facts the expanded panel states about its job, in reading order. The row above already
 * states the model-written description, so the panel states what the roster does not: the id
 * that names the job to every tool, when it started, the exit code the producer reported, how
 * many bytes it wrote, and the promotion a foreground call earned when its wait expired.
 */
export function jobFacts(job: JobView): readonly JobFact[] {
  const facts: JobFact[] = [{ key: "id", text: `job ${job.id}`, title: `Job id ${job.id}` }];
  if (job.origin === "promoted") {
    facts.push({
      key: "origin",
      text: "moved to background",
      title: "Started as a foreground call, then continued in the background after its wait",
    });
  }
  facts.push({
    key: "started",
    text: `started ${formatTurnClock(job.startedAt)}`,
    title: `Started ${fullClock(job.startedAt)}`,
  });
  if (job.exitCode !== undefined) {
    facts.push(
      job.exitCode === null
        ? { key: "exit", text: "no exit code", title: "Settled without reporting an exit code" }
        : { key: "exit", text: `exit ${job.exitCode}`, title: `Exit code ${job.exitCode}` },
    );
  }
  if (job.output.total > 0) {
    facts.push({
      key: "output",
      text: `${formatOutputBytes(job.output.total)} output`,
      title:
        job.output.earliest > 0
          ? `${job.output.total} bytes written; the oldest ${job.output.earliest} were dropped from memory`
          : `${job.output.total} bytes written`,
    });
  }
  return facts;
}

/**
 * Status marker semantics (upstream `:97-107`). `stopping` and `killed` share the attention colour:
 * both mean the work ended (or is ending) on request rather than on its own.
 */
export function dotState(status: JobStatus): StateDotState {
  switch (status) {
    case "running":
      return "ongoing";
    case "stopping":
      return "warning";
    case "completed":
      return "done";
    case "killed":
      return "warning";
    case "failed":
      return "error";
  }
}

/** Upstream `ordered` (`:165-178`): live rows in start order, then settled rows newest-first. */
export function ordered(jobs: readonly JobView[]): JobView[] {
  return [...jobs].sort((left, right) => {
    const liveLeft = isLiveJob(left);
    if (liveLeft !== isLiveJob(right)) return liveLeft ? -1 : 1;
    if (liveLeft) return left.startedAt - right.startedAt;
    // Two rows that settled in the same millisecond fall back to start order, so the sort never
    // depends on the host's map iteration.
    const finished = (right.finishedAt ?? right.startedAt) - (left.finishedAt ?? left.startedAt);
    return finished !== 0 ? finished : left.startedAt - right.startedAt;
  });
}

/** One expansion's read: loading, the host's retained window, or the refusal's own words. */
export type OutputRead =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: JobOutputView }
  | { readonly status: "failed"; readonly message: string };

/** One open expansion. The sequence makes a late read from a previous expansion inapplicable. */
export type Expansion = { readonly key: string; readonly seq: number };

/**
 * Two-press stop state (upstream `:180-186`): `armed` waits for the confirming second press (and
 * disarms on a timer), `pending` covers the in-flight call until the watch frame removes the
 * button, `failed` shows briefly after a refused stop.
 */
export type KillState = "idle" | "armed" | "pending" | "failed";

export type KillPhase = { readonly key: string; readonly state: Exclude<KillState, "idle"> };
