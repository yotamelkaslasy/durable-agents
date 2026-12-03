/** Internal instruction errors that must surface loudly on the submit path. */
export class InstructionsError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options);
    this.name = "InstructionsError";
  }
}

/** Whether a filesystem error reports a path that is absent rather than unavailable. */
export function isAbsentPathError(error: unknown): boolean {
  return isErrorCode(error, "ENOENT") || isErrorCode(error, "ENOTDIR");
}

function isErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}
