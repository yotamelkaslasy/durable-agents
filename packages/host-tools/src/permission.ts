import {
  PERMISSION_PRESETS,
  type PermissionPresetKey,
  type PermissionPresetView,
  type PermissionView,
} from "@durable-agents/contracts";
import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import { classifiedAs } from "./classification.js";
import type { ToolContext } from "./types.js";

/**
 * This host's permission model, and why it is not the reference's.
 *
 * The sandbox's own modes (`read-only | workspace-write | danger-full-access`) are a
 * separate, host-wide setting; these presets are this product's per-conversation
 * enforcement levels, so `read-only` here names the preset rather than the sandbox mode:
 *
 * - `read-only` — read/list/glob/grep and the git views are allowed; `write`, `edit`
 *   and the shell tools are refused with an ordinary tool error.
 * - `ask` — the same mutating tools are allowed only after a per-call approval
 *   request, which parks the run as `interrupted` until the reader decides.
 * - `auto` — every installed tool runs. A session with no stored document uses the
 *   host's configured `general.defaultPermission` (usually `auto`), so the preset a
 *   new session starts at is a Settings choice rather than a hard-coded one.
 *
 * The document carries the preset only: shell availability is host composition, not a
 * per-session switch, and Code Mode is always installed with no composer chip of its
 * own. The document is latest-only, so an older host's extra fields are ignored when
 * it is read — there is no data migration.
 */

/**
 * The host-written copy the pickers show — the session chip's and the Settings
 * page's default-permission select. Order is the picker's order.
 * @public
 */
export const PERMISSION_PRESET_VIEWS: PermissionPresetView[] = [
  {
    key: "read-only",
    label: "Read-only",
    description:
      "Read files and list the workspace. Write, edit, shell commands and terminal control are refused.",
  },
  {
    key: "ask",
    label: "Ask",
    description:
      "Write, edit, shell commands and terminal control wait for your approval before they run.",
  },
  {
    key: "auto",
    label: "Auto",
    description: "Every installed tool runs without asking.",
  },
];

/** A permission value the wire does not carry. Thrown before anything is written. */
export class InvalidPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPermissionError";
  }
}

/**
 * The contract's list is the validation: a preset outside it never reaches the document.
 * The host validates through this before it resolves the session, so a refused value writes
 * nothing; the gateway maps the error to `invalid/args`.
 */
export function requirePermissionPreset(value: string): PermissionPresetKey {
  if (!(PERMISSION_PRESETS as readonly string[]).includes(value)) {
    throw new InvalidPermissionError(`unknown permission preset: ${value}`);
  }
  return value as PermissionPresetKey;
}

/** The stored permission document's payload. */
export type PermissionState = {
  preset: PermissionPresetKey;
};

export type SessionMutationDecision =
  | { kind: "refuse"; reason: "read-only" | "subagent" }
  | { kind: "ask" }
  | { kind: "allow" };

export type SessionMutationPermission = (input: {
  preset: PermissionPresetKey;
  isSubagent: boolean;
}) => SessionMutationDecision;

/** The tool gate and host checkout admission share this ordered, pure decision. */
export const sessionMutationPermission: SessionMutationPermission = ({ preset, isSubagent }) => {
  switch (preset) {
    case "auto":
      return { kind: "allow" };
    case "read-only":
      return { kind: "refuse", reason: "read-only" };
    case "ask":
      return isSubagent ? { kind: "refuse", reason: "subagent" } : { kind: "ask" };
    default:
      return assertNever(preset);
  }
};

/** Absent or unreadable permission documents use the live host default in both callers. */
export async function readSessionMutation(
  read: () => Promise<PermissionState | undefined>,
  defaultPreset: () => PermissionPresetKey,
): Promise<PermissionState> {
  try {
    const stored = await read();
    return stored === undefined ? { preset: defaultPreset() } : { preset: stored.preset };
  } catch {
    return { preset: defaultPreset() };
  }
}

/**
 * The result-details code the permission gate writes on a policy refusal. The view
 * maps it to the row's neutral `denied` outcome, so a refusal is not drawn as a
 * failure the reader has to infer from the message text.
 */
export const PERMISSION_REFUSAL_CODE = "permission_denied";

/**
 * Latest-only, fork copies the current selection. Absent means the host's configured
 * default preset: the page shows that effective preset, never an invented "session"
 * provenance.
 */
export const PermissionDoc = defineDoc<PermissionState>({
  kind: "da.permission",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ preset: "auto" }),
});

type Runtime = Awaited<ReturnType<typeof Harness.open>>;

/**
 * The tools that change the workspace or run commands. The gate's own set: the coding tools plus
 * the four terminal tools that execute or control a process. Upstream's tool-terminal declares no
 * approval at all, so gating these is a deliberate local strengthening of its second exec path;
 * `terminal_read` and `terminal_list` are read-only and stay ungated. The membership and each
 * tool's reason live in `classification.ts` (`mutating`), the one review point the factory's
 * gates read.
 */
export const MUTATING_TOOL_NAMES: ReadonlySet<string> = classifiedAs("mutating");

/**
 * The stored document plus the provenance, or the default with no provenance. The
 * returned view lists every preset, because the picker offers the whole catalogue.
 *
 * A session with no `da.permission` document uses `defaultPreset`, the host's
 * configurable `general.defaultPermission`; the parameter defaults to `auto` so a
 * caller that has no settings reader keeps the old behavior.
 */
export function permissionViewOf(
  stored: PermissionState | undefined,
  defaultPreset: PermissionPresetKey = "auto",
): PermissionView {
  const state = stored ?? { preset: defaultPreset };
  return {
    preset: state.preset,
    presets: PERMISSION_PRESET_VIEWS.map((preset) => ({ ...preset })),
    source: stored === undefined ? "default" : "session",
  };
}

/** The stored document, or undefined when the host has never written one. */
export async function readPermission(
  harness: Runtime,
  id: ConversationId,
  context: ToolContext,
): Promise<PermissionState | undefined> {
  const value = await harness.snapshot(PermissionDoc, id, context);
  if (value === undefined) return undefined;
  // Older documents may carry fields this host no longer models; the preset is the
  // only one it reads, so the extra data is simply ignored.
  return { preset: value.preset };
}

/** Stores the preset and returns the effective view. */
export async function writePermission(
  harness: Runtime,
  id: ConversationId,
  preset: PermissionPresetKey,
  context: ToolContext,
): Promise<PermissionView> {
  await harness.commit(async (tx) => {
    const draft = await tx.doc(PermissionDoc, id);
    draft.preset = preset;
  }, context);
  return permissionViewOf({ preset });
}

/**
 * The one-line reason the approval card shows. Written by the host from the call's
 * arguments, so the page never re-derives a summary from them; the call's own text
 * may be long, so it is trimmed to one display line's worth.
 */
export function approvalSummary(toolName: string, args: unknown): string {
  const record =
    typeof args === "object" && args !== null && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  const path = typeof record["path"] === "string" ? record["path"] : undefined;
  if (toolName === "bash") {
    const command = typeof record["command"] === "string" ? record["command"] : "";
    return command.length === 0 ? "Run a shell command" : `Run: ${oneLine(command)}`;
  }
  if (toolName === "create_worktree") {
    const name = typeof record["name"] === "string" ? record["name"] : "";
    const from = typeof record["from"] === "string" ? record["from"] : "HEAD";
    return `Create branch ${oneLine(name)} from ${oneLine(from)}`;
  }
  if (toolName === "write") {
    return path === undefined ? "Write a file" : `Write ${oneLine(path)}`;
  }
  if (toolName === "edit") {
    return path === undefined ? "Edit a file" : `Edit ${oneLine(path)}`;
  }
  if (toolName === "terminal_open") {
    const type = typeof record["type"] === "string" ? record["type"] : undefined;
    return type === undefined || type.length === 0
      ? "Open a terminal"
      : `Open a ${oneLine(type)} terminal`;
  }
  if (toolName === "terminal_send") {
    return "Send input to a terminal";
  }
  if (toolName === "terminal_signal") {
    return "Signal a terminal process group";
  }
  if (toolName === "terminal_close") {
    return "Close a terminal session";
  }
  return `Run ${toolName}`;
}

function assertNever(value: never): never {
  throw new Error(`Unexpected permission preset: ${String(value)}`);
}

function oneLine(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > 160 ? `${collapsed.slice(0, 159)}…` : collapsed;
}
