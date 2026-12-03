import type { ToolOutcome, ToolRowState } from "@durable-agents/contracts";

/**
 * The tool row's run-state vocabulary, ported from
 * `apps/web/src/features/ai/ui/chat-tool-call-status-dot.tsx:1-40`.
 *
 * The reference derives `{ label, tone }` inside `toolCallStatus(part, parts)`
 * (`apps/web/src/features/ai/utils/tool-call-part.ts:263-303`). On this host the row state and
 * the outcome are **host facts** (`ToolCallView.rowState`, `.outcome`), so the port is the
 * reference's own label/tone table read as a pure lookup over those two fields.
 *
 * The labels this table can return are `Streaming args`, `Running`, `Done`, `Failed`,
 * `Stopped` and `Denied`, with the reference's tones. `Denied` is reachable: the permission
 * gate refuses a mutating call under `read-only` with the `permission_denied` details
 * code, which the host's view maps to the row's `denied` outcome. Three labels the reference's
 * function can return are **not** carried here, because the fact behind each has no producer on
 * this host: `Needs approval` (area 6's approval gate); and `Timed out` and `Output capped`
 * (the reference's own shell payload flags, which pi-durable's `bash` does not carry).
 * `capped` is not a `ToolOutcome` member at all, so there is no row for it. Nothing is
 * invented here for any of them.
 *
 * The reference's visible tone mark is not drawn: the user chose DSH's glyph-only row
 * (`docs/reference/dsh/ui-transcript-parity.md` §8.2), so every row states its run state
 * through `ToolCallStatusAnnouncement` alone. The module keeps its file name because the
 * two readers below are its contract; only the mark is gone.
 */

export type ToolCallStatus = {
  readonly label: string;
  readonly tone: "success" | "error" | "pending" | "neutral";
};

/**
 * The label depends on the state and, for two states, on the reason. A denial and a stop are
 * both `neutral` in the reference, and both have their own word because the accessible state
 * text is the only mark that says them (spec 04 AC 2).
 */
export function statusFor(rowState: ToolRowState, outcome?: ToolOutcome): ToolCallStatus {
  switch (rowState) {
    case "preparing":
      return { label: "Streaming args", tone: "pending" };
    case "running":
      return { label: "Running", tone: "pending" };
    case "ok":
      return { label: "Done", tone: "success" };
    case "stopped":
      return outcome === "denied"
        ? { label: "Denied", tone: "neutral" }
        : { label: "Stopped", tone: "neutral" };
    case "error":
      if (outcome === "denied") return { label: "Denied", tone: "neutral" };
      if (outcome === "cancelled") return { label: "Stopped", tone: "neutral" };
      return { label: "Failed", tone: "error" };
  }
}

type ToolCallStatusProps = {
  readonly status: ToolCallStatus;
};

/**
 * The row's run state for a screen reader, since no visible mark carries it. A settled row
 * says nothing: success needs no announcement, so the region stays mounted and empty.
 */
export function ToolCallStatusAnnouncement({ status }: ToolCallStatusProps) {
  return (
    <span className="daSrOnly" role="status">
      {status.tone === "error"
        ? `Tool failed: ${status.label}`
        : status.tone === "pending"
          ? `Tool ${status.label.toLowerCase()}`
          : ""}
    </span>
  );
}
