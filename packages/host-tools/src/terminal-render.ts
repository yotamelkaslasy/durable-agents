/**
 * Model rendering and canonical result shapes for the six persistent-terminal tools.
 *
 * Port of upstream `packages/experimental/tool-terminal/src/render.ts`.
 * Adaptation notes (the wave-3 Agent Note owns the full list):
 * - The `Rendered*` view types are the canonical `details` values this host commits and the
 *   client reads, so they are exported under the tool's names. Upstream's interfaces stay type
 *   aliases here because they cross the tool-result boundary as JSON.
 * - Upstream's `TextRetainer` is a separate package that is not
 *   ported: `retain` is the single-chunk head/tail case of that retainer, inlined with the
 *   same UTF-8-boundary trimming so a cut never introduces a replacement character.
 * - The background-send pump uses upstream's `renderSendRead` over the backend's consuming reader.
 *   Upstream registers a `JobOutputSource` and lets its registry pump it at `pumpPollMs`; this host
 *   pushes the rendered deltas into the job ring on its own bounded interval (the Wave 4 Agent
 *   Note records the producer-owns-the-pump deviation).
 */

import type {
  TerminalSendRead,
  TerminalSendResult,
  TerminalSessionStatus,
  TerminalSpawnResult,
  TerminalWaitReason,
} from "@durable-agents/host-terminal";

/** The wait reasons a settled send reports; the schema enum and the type share one tuple. */
export const TERMINAL_WAIT_REASONS = [
  "stdin_read",
  "inferred_idle",
  "timeout",
  "session_exit",
] as const satisfies readonly TerminalWaitReason[];

/** Top-level PTY process status in the canonical `details` value. */
export type TerminalSessionStatusDetails =
  | { readonly kind: "running" }
  | { readonly kind: "exited"; readonly exitCode: number | null; readonly signal: string | null };

/** One owner-visible session snapshot in the canonical `details` value. */
export type TerminalSessionDetails = {
  readonly sessionId: string;
  readonly name?: string;
  readonly type: string;
  readonly pid?: number;
  readonly status: TerminalSessionStatusDetails;
};

/** `terminal_open`'s canonical value: the published snapshot plus its bounded startup output. */
export type TerminalSpawnDetails = TerminalSessionDetails & { readonly motd: string };

/** `terminal_send`'s canonical value: one settled foreground send. */
export type TerminalSendDetails = {
  readonly kind: "foreground";
  readonly viewport: string;
  readonly waitReason: TerminalWaitReason;
  readonly sessionStatus: TerminalSessionStatusDetails;
  readonly truncated: boolean;
};

/** `terminal_send`'s canonical value: the background send's `pty-send` job id. */
export type TerminalBackgroundSendDetails = {
  readonly kind: "background";
  readonly jobId: string;
};

/** `terminal_read`'s canonical value: one bounded scrollback page. */
export type TerminalReadDetails = {
  readonly text: string;
  readonly totalLines: number;
  readonly lineBegin: number;
  readonly lineEnd: number;
  readonly truncated: boolean;
};

/** `terminal_signal`'s canonical value: the foreground process group that received it. */
export type TerminalSignalDetails = {
  readonly delivered: true;
  readonly targetPgid: number;
};

/** `terminal_close`'s canonical value: whether this call closed the session or awaited one. */
export type TerminalCloseDetails = {
  readonly sessionId: string;
  readonly outcome: "closed" | "already-closing";
};

/** Map the seam's status into the canonical JSON status (`NodeJS.Signals` is a string). */
export function canonicalStatus(status: TerminalSessionStatus): TerminalSessionStatusDetails {
  return status.kind === "running"
    ? { kind: "running" }
    : { kind: "exited", exitCode: status.exitCode, signal: status.signal };
}

/** Map one seam snapshot into the canonical `details` shape. */
export function canonicalSession(snapshot: {
  readonly sessionId: string;
  readonly name?: string;
  readonly type: string;
  readonly pid?: number;
  readonly status: TerminalSessionStatus;
}): TerminalSessionDetails {
  return {
    sessionId: snapshot.sessionId,
    ...(snapshot.name === undefined ? {} : { name: snapshot.name }),
    type: snapshot.type,
    ...(snapshot.pid === undefined ? {} : { pid: snapshot.pid }),
    status: canonicalStatus(snapshot.status),
  };
}

/** Map a published spawn result into the canonical `details` shape. */
export function canonicalSpawn(result: TerminalSpawnResult): TerminalSpawnDetails {
  return { ...canonicalSession(result), motd: result.motd };
}

/** Map one settled foreground send into the canonical `details` shape. */
export function canonicalSend(result: TerminalSendResult): TerminalSendDetails {
  return {
    kind: "foreground",
    viewport: result.viewport,
    waitReason: result.waitReason,
    sessionStatus: canonicalStatus(result.sessionStatus),
    truncated: result.truncated,
  };
}

/** Upstream's background-send acknowledgement (`tool-terminal/src/index.ts:236-241`). */
export function renderBackgroundSend(jobId: string): string {
  return `started background job ${jobId}`;
}

/**
 * Render one incremental background operation read (upstream `render.ts:133-142`): the delta plus its
 * Upstream truncation marker. The job ring applies its own retention and reports loss through the
 * read's `lossy` flag, so this adds only what the operation itself dropped.
 */
export function renderSendRead(read: TerminalSendRead): string {
  const separator = read.delta.endsWith("\n") || read.delta.length === 0 ? "" : "\n";
  return `${read.delta}${read.truncated ? `${separator}[output truncated]` : ""}`;
}

/** Upstream's settled-send job detail (`tool-terminal/src/index.ts:142-146`). */
export function sendJobDetail(result: TerminalSendResult): string {
  return result.sessionStatus.kind === "running"
    ? `wait: ${result.waitReason}`
    : `session exited: ${result.sessionStatus.exitCode ?? result.sessionStatus.signal ?? "unknown"}`;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TRUNCATED = "\n[output truncated]";

/** UTF-8 byte length of one string. */
function byteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/** Drop a trailing incomplete UTF-8 sequence so a prefix cut ends on a code point boundary. */
function trimTrailingPartialUtf8(bytes: Uint8Array): Uint8Array {
  let index = bytes.length - 1;
  while (index >= 0 && ((bytes[index] ?? 0) & 0xc0) === 0x80 && bytes.length - index <= 3)
    index -= 1;
  if (index < 0) return bytes;
  const lead = bytes[index] ?? 0;
  const expected = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : lead < 0xf8 ? 4 : 0;
  if (expected === 0) return bytes;
  return bytes.length - index < expected ? bytes.subarray(0, index) : bytes;
}

/** Drop leading continuation bytes so a suffix cut starts on a code point boundary. */
function trimLeadingContinuationUtf8(bytes: Uint8Array): Uint8Array {
  let index = 0;
  while (index < bytes.length && ((bytes[index] ?? 0) & 0xc0) === 0x80) index += 1;
  return bytes.subarray(index);
}

/** The single-chunk head/tail case of upstream's byte-oriented `TextRetainer`. */
function retain(text: string, maxBytes: number, kind: "head" | "tail"): string {
  const bytes = encoder.encode(text);
  if (bytes.byteLength <= maxBytes) return text;
  if (maxBytes <= 0) return "";
  return kind === "head"
    ? decoder.decode(trimTrailingPartialUtf8(bytes.subarray(0, maxBytes)))
    : decoder.decode(trimLeadingContinuationUtf8(bytes.subarray(bytes.length - maxBytes)));
}

/** Tail-fit `content` and append a fixed `suffix`, keeping the suffix whole when it fits. */
function fitWithSuffix(content: string, suffix: string, maxBytes: number): string {
  const fixedBytes = byteLength(suffix);
  if (fixedBytes >= maxBytes) return retain(suffix, maxBytes, "tail");
  return `${retain(content, maxBytes - fixedBytes, "tail")}${suffix}`;
}

/** Head-fit `prefix` and tail-fit `content`, marking the omitted middle. */
function fitWithPrefix(prefix: string, content: string, maxBytes: number): string {
  const fixed = `${prefix}${TRUNCATED}`;
  const fixedBytes = byteLength(fixed);
  if (fixedBytes >= maxBytes) return retain(fixed, maxBytes, "head");
  return `${prefix}${retain(content, maxBytes - fixedBytes, "tail")}${TRUNCATED}`;
}

/** Body plus a metadata suffix, adding the upstream truncation marker when the page was cut. */
function boundBodyWithSuffix(
  content: string,
  metadata: string,
  upstreamTruncated: boolean,
  maxBytes: number,
): string {
  const suffix = `${metadata}${upstreamTruncated ? TRUNCATED : ""}`;
  const complete = `${content}${suffix}`;
  if (byteLength(complete) <= maxBytes) return complete;
  return fitWithSuffix(content, `${metadata}${TRUNCATED}`, maxBytes);
}

/**
 * Bound one complete terminal acknowledgement while preserving UTF-8 cuts.
 * @param text - complete acknowledgement text.
 * @param maxBytes - positive final result cap.
 * @returns bounded text with a truncation marker when it fits.
 */
export function boundTerminalText(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  const markerBytes = byteLength(TRUNCATED);
  if (markerBytes >= maxBytes) return retain(TRUNCATED, maxBytes, "tail");
  return `${retain(text, maxBytes - markerBytes, "head")}${TRUNCATED}`;
}

/**
 * Render one created session and its bounded MOTD.
 * @param result - published spawn result.
 * @param maxBytes - complete UTF-8 result cap.
 * @returns Model-facing session acknowledgement.
 */
export function renderSpawn(result: TerminalSpawnDetails, maxBytes: number): string {
  const label =
    result.name === undefined ? result.sessionId : `${result.sessionId} (${result.name})`;
  const prefix = `started terminal session ${label} [type: ${result.type}]\n`;
  const motd = result.motd || "(no startup output)";
  const complete = `${prefix}${motd}`;
  return byteLength(complete) <= maxBytes ? complete : fitWithPrefix(prefix, motd, maxBytes);
}

/**
 * Render one settled interactive send.
 * @param result - settled send outcome.
 * @param maxBytes - complete UTF-8 result cap.
 * @returns Terminal output plus wait/session markers.
 */
export function renderSend(result: TerminalSendDetails, maxBytes: number): string {
  const output = result.viewport || "(no new output)";
  const status =
    result.sessionStatus.kind === "running"
      ? "running"
      : `exited code=${result.sessionStatus.exitCode ?? "null"} signal=${result.sessionStatus.signal ?? "null"}`;
  return boundBodyWithSuffix(
    output,
    `\n[wait: ${result.waitReason}]\n[session: ${status}]`,
    result.truncated,
    maxBytes,
  );
}

/**
 * Render one bounded historical page.
 * @param result - retained scrollback page.
 * @param maxBytes - complete UTF-8 result cap.
 * @returns Page text plus pagination and truncation markers.
 */
export function renderRead(result: TerminalReadDetails, maxBytes: number): string {
  const output = result.text || "(no retained output)";
  return boundBodyWithSuffix(
    output,
    `\n[lines: ${result.lineBegin}-${result.lineEnd} of ${result.totalLines}]`,
    result.truncated,
    maxBytes,
  );
}

/**
 * Render owner-visible live sessions.
 * @param sessions - fresh owner-scoped snapshots.
 * @param maxBytes - complete UTF-8 result cap.
 * @returns One line per session or the empty marker.
 */
export function renderList(sessions: readonly TerminalSessionDetails[], maxBytes: number): string {
  if (sessions.length === 0) return "(no terminal sessions)";
  const text = sessions
    .map((session) => {
      const name = session.name === undefined ? "" : ` (${session.name})`;
      const pid = session.pid === undefined ? "" : ` pid=${session.pid}`;
      const status =
        session.status.kind === "running"
          ? "running"
          : `exited code=${session.status.exitCode ?? "null"} signal=${session.status.signal ?? "null"}`;
      return `${session.sessionId}${name} [${session.type}] ${status}${pid}`;
    })
    .join("\n");
  return boundBodyWithSuffix(text, "", false, maxBytes);
}
