import type { CodeModeActivityView } from "@durable-agents/contracts";

import type { CodeModeEvent } from "./chat-code-mode-events.tsx";

/**
 * Adapts the host's live Code Mode activity to the ported activity rows.
 *
 * **Deviation from the reference.** The reference's `code_mode:*` events come from its
 * client-side TypeScript runner's stream and are remembered in a store; this host runs
 * Code Mode on the host (pi-durable's QuickJS `codemode` tool), so the only live fact it
 * publishes is the harness's nested-call list — `SessionView.codeModeActivity`, read from
 * `pi.live.nestedTools`. The mapping therefore reads the host's own facts: a script's
 * call is a call row, and the harness's own error flag and duration choose the result
 * row. The reference's `console` and execution markers have no producer here and are not
 * invented.
 *
 * The list is presentation only: it disappears when the parent call settles, and the
 * committed `codemode` tool row keeps the same calls in its result details.
 */
export function codeModeEventsFromActivity(
  activity: readonly CodeModeActivityView[] | undefined,
): readonly CodeModeEvent[] {
  if (activity === undefined || activity.length === 0) return [];
  return activity.map((call) => {
    if (call.status !== "done") {
      return { type: "code_mode:external_call", message: call.name } as const;
    }
    if (call.isError === true) {
      return {
        type: "code_mode:external_error",
        message: call.error === undefined ? call.name : `${call.name}: ${call.error}`,
      } as const;
    }
    return {
      type: "code_mode:external_result",
      message: call.durationMs === undefined ? call.name : `${call.name} · ${call.durationMs} ms`,
    } as const;
  });
}
