/** A thrown value's own message, or the caller's copy when it carries none. */
export function errorMessage(cause: unknown, fallback?: string): string {
  if (cause instanceof Error && cause.message !== "") return cause.message;
  if (fallback !== undefined) return fallback;
  return String(cause);
}
