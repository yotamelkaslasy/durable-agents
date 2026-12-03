/**
 * The row's formatting seat, ported from
 * `apps/web/src/features/ai/ui/tool-row-format.ts:1-21`.
 *
 * `formatToolArguments` delegates to the reference's own `formatArguments`
 * (`utils/tool-call-part.ts:97-111`), kept here rather than in the shell slice because this is
 * its only consumer: `null`/`undefined` → the empty string; a string → pretty-printed JSON
 * when it parses, otherwise the same string untrimmed; anything else → pretty JSON; a value
 * with no JSON reading → the compact `JSON.stringify` result, exactly as the reference falls
 * back. No new user-visible copy is introduced.
 *
 * The collapsed row must not format its arguments or result, so both live behind this module:
 * the expanded body is the only caller.
 */

/**
 * The reference's `formatArguments`: a string that parses becomes pretty JSON, one that does
 * not is returned as it arrived, and a value the JSON writer cannot render falls back to its
 * compact form. `JSON.stringify` returning `undefined` (a function, a symbol) yields the empty
 * string.
 */
export function formatToolArguments(raw: unknown): string {
  if (raw == null) return "";
  if (typeof raw === "string") {
    try {
      return JSON.stringify(JSON.parse(raw) as unknown, null, 2);
    } catch {
      return raw;
    }
  }
  try {
    return JSON.stringify(raw, null, 2) ?? "";
  } catch {
    return JSON.stringify(raw) ?? "";
  }
}

/** The result's own text. A string is already the text; anything else is pretty-printed. */
export function formatToolOutput(output: unknown): string {
  if (output == null) return "";
  if (typeof output === "string") return output;
  try {
    return JSON.stringify(output, null, 2) ?? "";
  } catch {
    return JSON.stringify(output) ?? "";
  }
}
