import type { ToolExecutionResult, ToolPark } from "@earendil-works/pi-durable";

/**
 * A park is Durable control flow, never a completed (possibly empty) tool result.
 * Only a park carries the `kind` discriminant (`sleep` or `wait`); a result's is `never`.
 */
export function isToolPark(result: ToolExecutionResult | ToolPark): result is ToolPark {
  return result.kind === "sleep" || result.kind === "wait";
}
