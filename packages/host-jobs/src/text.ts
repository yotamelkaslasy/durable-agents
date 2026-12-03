/** The model-facing text block every job tool already returns. */
export function textOutput(text: string): { type: "text"; text: string }[] {
  return [{ type: "text", text }];
}
