/**
 * Tag-safe JSON for the model-visible reference envelope, ported from upstream's
 * `packages/context/session-reference/src/serialization.ts`.
 */

/**
 * Serialize JSON while preventing source data from spelling an XML-like framing tag:
 * every `<` in the serialized text becomes the lossless JSON escape `\u003c`, so the
 * parse result is unchanged and no data can close the `<referenced-sessions>` tag.
 */
export function stringifyTagSafeJson(value: unknown): string {
  const serialized: unknown = JSON.stringify(value);
  if (typeof serialized !== "string") {
    throw new TypeError("session-reference data is not JSON-serializable");
  }
  return serialized.replaceAll("<", "\\u003c");
}
