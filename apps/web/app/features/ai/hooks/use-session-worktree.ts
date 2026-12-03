import { useState } from "react";
import type { SessionSummary, SessionView } from "@durable-agents/contracts";

export type WorktreeOffer =
  | { readonly kind: "absent" }
  | { readonly kind: "disabled"; readonly reason: string }
  | { readonly kind: "ready" };

/** The empty hero's view-only intent. Unknown facts never become permission to create. */
export function useSessionWorktree({
  view,
  row,
}: {
  readonly view: SessionView;
  readonly row: SessionSummary | undefined;
}) {
  const offer: WorktreeOffer =
    row === undefined ||
    !view.blank ||
    view.checkout !== undefined ||
    view.gitError !== undefined ||
    row.origin === "subagent" ||
    view.git?.repository !== true ||
    view.git.head === undefined ||
    view.permission?.preset === undefined ||
    view.git.workspaceIsRoot === undefined
      ? { kind: "absent" }
      : view.git.workspaceIsRoot === false
        ? { kind: "disabled", reason: "This workspace is inside a repository but is not its root." }
        : view.git.head === "unborn"
          ? { kind: "disabled", reason: "The branch has no commit yet." }
          : view.permission.preset === "read-only"
            ? { kind: "disabled", reason: "A read-only session cannot create a worktree." }
            : { kind: "ready" };
  const [selection, setSelection] = useState({ sessionId: view.sessionId, checked: false });
  // Router can reuse this component for another session, including a ready cached frame.
  // A checked intent belongs only to the session in which the reader ticked it.
  // Match the route's guarded render adjustment rather than scheduling a second
  // render from an effect: loss of readiness retires the local intent immediately.
  if (selection.sessionId !== view.sessionId || (selection.checked && offer.kind !== "ready")) {
    setSelection({ sessionId: view.sessionId, checked: false });
  }

  return {
    offer,
    checked: offer.kind === "ready" && selection.sessionId === view.sessionId && selection.checked,
    setChecked: (checked: boolean) => setSelection({ sessionId: view.sessionId, checked }),
  };
}
