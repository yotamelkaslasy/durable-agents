import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { redactSecrets } from "@durable-agents/host-tools";

/**
 * The host's one log file: rotating, bounded, redacted, and synchronous.
 *
 * The backend's operator surface had no durable account of a process failure: the
 * harness report and the entry path wrote to stderr, which the supervisor captured and
 * the next restart discarded. This module writes one file under
 * `<dataDir>/logs/host.log`, rotates it at a byte bound, keeps the newest `maxFiles`
 * files, and runs every line through the tool boundary's redactor, so a token a command
 * printed is not preserved in an operator file the model never saw.
 *
 * Writes are synchronous on purpose: the entry path, the process handlers and a fatal
 * harness report must land a line before the process exits, and a queued async write
 * would be lost. A write failure is swallowed to stderr once — a logger must not become
 * the reason the host dies.
 *
 * Redaction is per entry, not across entries: one log call is one line (newlines are
 * escaped), so a value split across two calls is a named limit, the same limit the tool
 * boundary states.
 */

export type HostLogLevel = "debug" | "info" | "warn" | "error";

/** Ascending severity; a level filter keeps entries at or above its threshold. */
export const HOST_LOG_LEVELS: readonly HostLogLevel[] = ["debug", "info", "warn", "error"];

/** The current file's name; rotations are `host.log.1` … `host.log.<maxFiles - 1>`. */
export const HOST_LOG_FILE_NAME = "host.log";

/** One entry's line budget before rotation is reconsidered: 5 MiB. */
const DEFAULT_HOST_LOG_MAX_BYTES = 5 * 1024 * 1024;

/** The newest files kept, current included: the current file plus three rotations. */
const DEFAULT_HOST_LOG_MAX_FILES = 4;

/** One entry's message bound; a stack trace is already the exception's own text. */
const HOST_LOG_MESSAGE_MAX_CHARS = 8_192;

export interface HostLogOptions {
  /** The data directory; the log lives under `<directory>/logs`. */
  readonly directory: string;
  readonly maxBytes?: number;
  readonly maxFiles?: number;
  /** The clock the timestamp reads; tests pin it. */
  readonly now?: () => Date;
}

/** The one writer. Every method is total: a failed write is reported, never thrown. */
export interface HostLog {
  readonly path: string;
  debug(message: string, code?: string): void;
  info(message: string, code?: string): void;
  warn(message: string, code?: string, error?: unknown): void;
  error(message: string, code?: string, error?: unknown): void;
  close(): void;
}

/** The active process log, installed once by the entry point. */
let active: HostLog | undefined;

/** The active log, or undefined before the entry point installs one. */
export function hostLog(): HostLog | undefined {
  return active;
}

/** The stable code a typed failure or an error carries; `UNKNOWN` when it carries none. */
export function errorCodeOf(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  if (error instanceof Error && error.name.length > 0) return error.name;
  return "UNKNOWN";
}

/** The log file path for one data directory. */
export function hostLogPath(directory: string): string {
  return join(directory, "logs", HOST_LOG_FILE_NAME);
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : JSON.stringify(error);
}

function stackOf(error: unknown): string {
  return error instanceof Error && error.stack !== undefined ? error.stack : "";
}

/** One physical entry: one line, newlines escaped, redacted, and length-bounded. */
function renderEntry(
  level: HostLogLevel,
  iso: string,
  message: string,
  code: string | undefined,
  error: unknown,
): string {
  const label = level.toUpperCase().padEnd(5, " ");
  const tag = code === undefined ? "" : `[${code}] `;
  const suffix =
    error === undefined
      ? ""
      : `: ${messageOf(error)}${stackOf(error) === "" ? "" : `\n${stackOf(error)}`}`;
  const body = redactSecrets(`${iso} ${label} ${tag}${message}${suffix}`)
    .replaceAll("\r\n", "\\n")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .slice(0, HOST_LOG_MESSAGE_MAX_CHARS);
  return `${body}\n`;
}

/**
 * Open the process log, creating `<directory>/logs`. Any failure here throws a typed
 * error naming the path: a host that cannot write its log would silently lose the
 * evidence the log exists to keep.
 */
export function openHostLog(options: HostLogOptions): HostLog {
  const path = hostLogPath(options.directory);
  const maxBytes = options.maxBytes ?? DEFAULT_HOST_LOG_MAX_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_HOST_LOG_MAX_FILES;
  const now = options.now ?? (() => new Date());
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError("host log: maxBytes must be a positive safe integer");
  }
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) {
    throw new TypeError("host log: maxFiles must be a positive safe integer");
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let broken = false;

  const rotate = (): void => {
    // Keep the newest `maxFiles` total: drop the oldest backup, shift every name up,
    // then move the current file to `.1`. A rename that races a missing file is fine.
    const oldest = `${path}.${maxFiles - 1}`;
    if (maxFiles > 1 && existsSync(oldest)) {
      try {
        rmSync(oldest, { force: true });
      } catch {
        // The next rotation retries; a lost backup is not a reason to stop logging.
      }
    }
    for (let index: number = maxFiles - 2; index >= 1; index -= 1) {
      const from = `${path}.${index}`;
      if (!existsSync(from)) continue;
      try {
        renameSync(from, `${path}.${index + 1}`);
      } catch {
        // Best effort: the current append still lands.
      }
    }
    try {
      if (existsSync(path)) renameSync(path, `${path}.1`);
    } catch {
      // A failed rename grows the current file; the bound is a guide, not a jail.
    }
  };

  const write = (
    level: HostLogLevel,
    message: string,
    code: string | undefined,
    error: unknown,
  ): void => {
    if (broken) return;
    const line = renderEntry(level, now().toISOString(), message, code, error);
    const bytes = Buffer.byteLength(line, "utf8");
    try {
      const size = existsSync(path) ? statSync(path).size : 0;
      if (maxFiles > 1 && size > 0 && size + bytes > maxBytes) rotate();
      appendFileSync(path, line, { encoding: "utf8", mode: 0o600 });
    } catch (writeError: unknown) {
      // A logger never throws: say once on stderr, then stop trying, so a broken disk
      // does not turn every report into a second failure.
      broken = true;
      process.stderr.write(`[durable-agents] host log write failed: ${messageOf(writeError)}\n`);
    }
  };

  const log: HostLog = {
    path,
    debug: (message, code) => write("debug", message, code, undefined),
    info: (message, code) => write("info", message, code, undefined),
    warn: (message, code, error) => write("warn", message, code, error),
    error: (message, code, error) => write("error", message, code, error),
    close: () => {
      if (active === log) active = undefined;
    },
  };
  active = log;
  return log;
}

/** The newest files of one log, current first. */
function logFiles(directory: string, maxFiles: number): string[] {
  const path = hostLogPath(directory);
  const files: string[] = [];
  for (let index = 0; index < maxFiles; index += 1) {
    const file = index === 0 ? path : `${path}.${index}`;
    if (existsSync(file)) files.push(file);
  }
  return files;
}

function levelOf(line: string): HostLogLevel | undefined {
  const match = /^\S+ (DEBUG|INFO|WARN|ERROR) /u.exec(line);
  const label = match?.[1];
  return label === undefined ? undefined : (label.toLowerCase() as HostLogLevel);
}

/**
 * The last `lines` entries at or above `level`, oldest first. Reads from the newest
 * file backwards so a tail costs only what it returns. A line whose level cannot be
 * parsed is kept without a filter and dropped with one.
 */
export function readHostLog(
  options: HostLogOptions & {
    readonly lines?: number;
    readonly level?: HostLogLevel;
    readonly maxFiles?: number;
  },
): string[] {
  const directory = options.directory;
  const lines = options.lines ?? 50;
  const threshold = options.level === undefined ? 0 : HOST_LOG_LEVELS.indexOf(options.level);
  if (!Number.isSafeInteger(lines) || lines < 1) {
    throw new TypeError("logs: lines must be a positive safe integer");
  }
  const collected: string[] = [];
  for (const file of logFiles(directory, options.maxFiles ?? DEFAULT_HOST_LOG_MAX_FILES)) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const entries = text.split("\n").filter((line) => line.length > 0);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const line = entries[index] ?? "";
      if (options.level !== undefined) {
        const level = levelOf(line);
        if (level === undefined) continue;
        if (HOST_LOG_LEVELS.indexOf(level) < threshold) continue;
      }
      collected.push(line);
      if (collected.length >= lines) return collected.reverse();
    }
  }
  return collected.reverse();
}
