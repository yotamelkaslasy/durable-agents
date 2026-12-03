import type { ToolExecutionResult } from "@earendil-works/pi-durable";

/**
 * The model-facing channel of a tool result is pi-ai content **blocks**, not a
 * bare string (`ToolResultMessage["content"]`, which pi-durable types as the
 * result's `output`). Every tool in this package answers in text, so this is the
 * one conversion, in one place.
 */
export type TextOutput = NonNullable<ToolExecutionResult["output"]>;

export function textOutput(text: string): TextOutput {
  return [{ type: "text", text }];
}
