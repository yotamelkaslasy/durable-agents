import type { PermissionPresetKey } from "@durable-agents/contracts";
import type { PromptRegistry } from "@durable-agents/host-system-prompt";
import { PERMISSION_PRESET_VIEWS } from "./permission.js";

/**
 * The model-facing permission preset. A runtime context, never a system-prompt
 * section: it names a live session fact, and a change appends a new snapshot
 * instead of rewriting the cached prefix.
 *
 * The sentences are this host's. Upstream narrates `ask`/`never`; `never` means
 * automatic rejection, which is the opposite of this host's `auto`.
 */

/** The runtime-context attribution name of the permission preset. */
export const PERMISSION_PRESET_CONTEXT_NAME = "permission:preset";

/** Sourced-notice attribution. Chat hides `da.context`; the model still reads it. */
export const PERMISSION_NOTICE_SOURCE = "permission";

export const PERMISSION_NOTICE_PRODUCER = "host";

export const PERMISSION_NOTICE_FORM = "notice";

/** One pending notice per session: a second change replaces the queued text. */
export const PERMISSION_NOTICE_KEY = "permission:notice";

/**
 * The sync read the prompt assembly uses. The document is the owner; the host
 * primes this mirror from the document before every assembly.
 */
export class PermissionPresetMirror {
  readonly #values = new Map<string, PermissionPresetKey>();

  get(sessionId: string): PermissionPresetKey | undefined {
    return this.#values.get(sessionId);
  }

  set(sessionId: string, preset: PermissionPresetKey): void {
    this.#values.set(sessionId, preset);
  }
}

/** The picker label a switch notice names. */
function permissionPresetLabel(preset: PermissionPresetKey): string {
  const view = PERMISSION_PRESET_VIEWS.find((item) => item.key === preset);
  return view === undefined ? preset : view.label;
}

/** The complete current meaning of one preset. */
export function permissionPresetText(preset: PermissionPresetKey): string {
  switch (preset) {
    case "read-only":
      return (
        "This session's permission preset is read-only: write, edit, shell commands and terminal " +
        "control are refused. " +
        "Do not ask for an approval this preset will not grant."
      );
    case "ask":
      return (
        "This session's permission preset is ask: write, edit, shell commands and terminal control " +
        "wait for the reader. " +
        "A denial refuses that call; do not retry it another way."
      );
    case "auto":
      return (
        "This session's permission preset is auto: write, edit, shell commands and terminal control " +
        "run without asking."
      );
    default: {
      const unreachable: never = preset;
      throw new Error(`unreachable permission preset: ${String(unreachable)}`);
    }
  }
}

/** The transition sentence. Labels are the picker labels, not the document keys. */
export function permissionSwitchNotice(
  previous: PermissionPresetKey,
  next: PermissionPresetKey,
): string {
  return (
    `The user changed the permission preset from "${permissionPresetLabel(previous)}" ` +
    `to "${permissionPresetLabel(next)}".`
  );
}

/**
 * Register the permission-preset runtime context. The text provider reads the
 * mirror, then the live default, so a Settings save reaches the next assembly
 * without re-registering. An assembly with no session id renders empty.
 * Returns the registry disposer.
 */
export function registerPermissionPresetContext(
  prompt: PromptRegistry,
  mirror: PermissionPresetMirror,
  defaultPreset: () => PermissionPresetKey,
): () => void {
  return prompt.context({
    name: PERMISSION_PRESET_CONTEXT_NAME,
    order: prompt.getContextOrder("PERMISSION_PRESET"),
    interpolate: false,
    text: (input) => {
      if (input.sessionId.length === 0) return "";
      return permissionPresetText(mirror.get(input.sessionId) ?? defaultPreset());
    },
  });
}
