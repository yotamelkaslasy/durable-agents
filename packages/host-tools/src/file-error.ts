import type { ToolExecutionResult, ToolRegistration } from "@earendil-works/pi-durable";
import { FileError, type FileErrorCode } from "@earendil-works/pi-durable/env";

import { textOutput } from "./text-output.js";
import type { JsonValue } from "./types.js";

/**
 * Stable filesystem failure codes, upstream's `FsErrorCode`
 * (`packages/fs/fs/src/types.ts`).
 *
 * Pi's `FileError` carries a different vocabulary and the harness flattens a throw
 * into message text. This module maps the codes Pi actually raises onto upstream's
 * strings and returns them on `details.code`, so a caller can branch without
 * parsing the sentence. Codes Pi never raises (`FS_TOO_LARGE`, `FS_AMBIGUOUS_EDIT`,
 * `FS_EDIT_NOT_FOUND`, `FS_SANDBOX_DENIED`, `FS_NOT_TEXT`, `FS_NOT_OBSERVED`,
 * `FS_STALE_VERSION`) are not invented from prose; the tools that own those
 * failures already write their own codes.
 */
export const FS_ERROR_CODES = [
  "FS_NOT_FOUND",
  "FS_NOT_DIRECTORY",
  "FS_NOT_TEXT",
  "FS_NOT_REGULAR_FILE",
  "FS_TOO_LARGE",
  "FS_PERMISSION_DENIED",
  "FS_SANDBOX_DENIED",
  "FS_IO_ERROR",
  "FS_STALE_VERSION",
  "FS_NOT_OBSERVED",
  "FS_AMBIGUOUS_EDIT",
  "FS_EDIT_NOT_FOUND",
  "FS_ABORTED",
] as const;

export type FsErrorCode = (typeof FS_ERROR_CODES)[number];

const PI_FILE_ERROR_CODE: Record<FileErrorCode, FsErrorCode> = {
  not_found: "FS_NOT_FOUND",
  not_directory: "FS_NOT_DIRECTORY",
  is_directory: "FS_NOT_REGULAR_FILE",
  permission_denied: "FS_PERMISSION_DENIED",
  aborted: "FS_ABORTED",
  invalid: "FS_IO_ERROR",
  not_supported: "FS_IO_ERROR",
  unknown: "FS_IO_ERROR",
};

/** A short recovery sentence, in the same role as the observation refusals' retry hint. */
const RETRY_HINT: Partial<Record<FsErrorCode, string>> = {
  FS_NOT_FOUND: "Check the path, then retry.",
  FS_NOT_DIRECTORY: "The path is not a directory.",
  FS_NOT_REGULAR_FILE: "The path is not a regular file.",
  FS_PERMISSION_DENIED: "Permission was denied.",
  FS_IO_ERROR: "Retry the file call.",
  FS_ABORTED: "The call was aborted.",
};

function requestedPath(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const path = (args as { readonly path?: unknown }).path;
  return typeof path === "string" && path.length > 0 ? path : undefined;
}

/** The `FileError` itself, or the one Pi chained as `cause` after flattening the sentence. */
export function fileErrorOf(error: unknown): FileError | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current instanceof Error && !seen.has(current)) {
    if (current instanceof FileError) return current;
    seen.add(current);
    current = current.cause;
  }
  return undefined;
}

/**
 * A file-tool throw that carries a `FileError`, as a structured error result.
 * Anything else is `undefined`: the caller rethrows so the harness still reports it.
 */
export function fileErrorResult(
  error: unknown,
  path: string | undefined,
): ToolExecutionResult | undefined {
  const fileError = fileErrorOf(error);
  if (fileError === undefined) return undefined;
  const code = PI_FILE_ERROR_CODE[fileError.code];
  const hint = RETRY_HINT[code];
  const base = error instanceof Error && error.message !== "" ? error.message : fileError.message;
  const message = hint === undefined || base.includes(hint) ? base : `${base} ${hint}`;
  const resolvedPath = fileError.path ?? path;
  const details: JsonValue = {
    code,
    ...(resolvedPath === undefined ? {} : { path: resolvedPath }),
    error: message,
  };
  return { output: textOutput(message), isError: true, details };
}

/**
 * Catch a `read`/`write`/`edit` throw and return {@link fileErrorResult}.
 * Sits outside file observation so a missing-file read still records absence
 * before this wrapper turns the rethrow into a result.
 */
export function withFileErrorCodes(tool: ToolRegistration): ToolRegistration {
  if (tool.name !== "read" && tool.name !== "write" && tool.name !== "edit") return tool;
  return {
    ...tool,
    async execute(args, api, context) {
      try {
        return await tool.execute(args, api, context);
      } catch (error) {
        const mapped = fileErrorResult(error, requestedPath(args));
        if (mapped !== undefined) return mapped;
        throw error;
      }
    },
  };
}
