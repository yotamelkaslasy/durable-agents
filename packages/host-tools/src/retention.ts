import {
  TOOL_RESULT_HEAD_BYTES,
  TOOL_RESULT_INLINE_MAX_BYTES,
  TOOL_RESULT_TAIL_BYTES,
} from "./constants.js";
import type { ArtifactRef } from "./artifact-store.js";

/**
 * The byte arithmetic behind the tool-result boundary and the artifact read
 * window, ported from the reference's `packages/fs/artifacts/src/retention.ts`.
 * Pure, and never splits a surrogate pair.
 */

export function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

const SEGMENT = 256;

function consumeForward(
  codePoints: string[],
  start: number,
  cap: number,
): { next: number; bytes: number } {
  let bytes = 0;
  let index = start;
  while (index < codePoints.length) {
    const end = Math.min(index + SEGMENT, codePoints.length);
    const segmentBytes = byteLength(codePoints.slice(index, end).join(""));
    if (bytes + segmentBytes <= cap) {
      bytes += segmentBytes;
      index = end;
      continue;
    }
    while (index < end) {
      const codePoint = codePoints[index];
      if (codePoint === undefined) break;
      const one = byteLength(codePoint);
      if (bytes + one > cap) return { next: index, bytes };
      bytes += one;
      index++;
    }
  }
  return { next: index, bytes };
}

function consumeBackward(
  codePoints: string[],
  end: number,
  floor: number,
  cap: number,
): { start: number; bytes: number } {
  let bytes = 0;
  let index = end;
  while (index > floor) {
    const start = Math.max(floor, index - SEGMENT);
    const segmentBytes = byteLength(codePoints.slice(start, index).join(""));
    if (bytes + segmentBytes <= cap) {
      bytes += segmentBytes;
      index = start;
      continue;
    }
    while (index > start) {
      const codePoint = codePoints[index - 1];
      if (codePoint === undefined) break;
      const one = byteLength(codePoint);
      if (bytes + one > cap) return { start: index, bytes };
      bytes += one;
      index--;
    }
  }
  return { start: index, bytes };
}

/** The whole text rides in head when it fits both budgets. */
export function splitHeadTail(
  text: string,
  headBytes: number,
  tailBytes: number,
): { head: string; tail: string; omitted: number } {
  const total = byteLength(text);
  if (total <= headBytes + tailBytes) return { head: text, tail: "", omitted: 0 };
  const codePoints = Array.from(text);
  const headRun = consumeForward(codePoints, 0, headBytes);
  const tailRun = consumeBackward(codePoints, codePoints.length, headRun.next, tailBytes);
  return {
    head: codePoints.slice(0, headRun.next).join(""),
    tail: codePoints.slice(tailRun.start).join(""),
    omitted: total - headRun.bytes - tailRun.bytes,
  };
}

/** How many lines of an omitted region carried one of the fixed evidence markers. */
export interface OmissionEvidence {
  readonly matchedLines: number;
  readonly markers: readonly string[];
}

/**
 * Count the omitted lines that contain at least one evidence marker. Each line counts
 * once however many markers it contains: the statement is about matched lines, not
 * marker occurrences.
 */
export function countEvidenceLines(text: string, markers: readonly string[]): number {
  let matched = 0;
  for (const line of text.split("\n")) {
    if (markers.some((marker) => line.includes(marker))) matched += 1;
  }
  return matched;
}

/** The evidence clause of an omission marker; absent when no omitted line matched. */
function evidenceClause(evidence: OmissionEvidence | undefined): string {
  if (evidence === undefined || evidence.matchedLines === 0) return "";
  const line = evidence.matchedLines === 1 ? "line" : "lines";
  const markers = evidence.markers.map((marker) => JSON.stringify(marker)).join(", ");
  return `; ${String(evidence.matchedLines)} matched ${line} omitted for ${markers}`;
}

/**
 * The omission marker. It names only the opaque artifact id — never a filesystem
 * path — and the exact `read_tool_output` call that pages it back. With no store
 * it says so instead of pointing at nothing. An evidence count, when present, is
 * labeled as matched lines and never as failures.
 */
export function truncationMarker(
  omittedBytes: number,
  ref: ArtifactRef | null,
  evidence?: OmissionEvidence,
): string {
  const pointer =
    ref === null
      ? "artifact store unavailable; middle dropped"
      : `full output: artifact ${ref.artifactId}; use read_tool_output {"artifactId":"${ref.artifactId}"}`;
  return `\n\n[... ${omittedBytes} bytes omitted${evidenceClause(evidence)} — ${pointer} ...]\n\n`;
}

/** The evidence in the region the retained head and tail leave out, if markers were requested. */
function omittedEvidence(
  text: string,
  head: string,
  tail: string,
  markers: readonly string[] | undefined,
): OmissionEvidence | undefined {
  if (markers === undefined || markers.length === 0) return undefined;
  const omitted = text.slice(head.length, text.length - tail.length);
  const matchedLines = countEvidenceLines(omitted, markers);
  return matchedLines === 0 ? undefined : { matchedLines, markers };
}

export interface BoundedText {
  readonly body: string;
  readonly bytesOmitted: number;
  readonly artifactRef: ArtifactRef | null;
}

/**
 * Head + marker + tail within the inline cap; the marker is never itself truncated
 * away. `evidenceMarkers` asks the marker to count the omitted lines containing one
 * of them. A marker that grows after the retained text shrinks is recomputed, so the
 * count always describes exactly the bytes the final marker leaves out.
 */
export function buildBoundedResult(
  text: string,
  ref: ArtifactRef | null,
  options: {
    inlineMaxBytes?: number;
    headBytes?: number;
    tailBytes?: number;
    evidenceMarkers?: readonly string[];
  } = {},
): BoundedText {
  const requestedMax = options.inlineMaxBytes ?? TOOL_RESULT_INLINE_MAX_BYTES;
  const total = byteLength(text);
  if (total <= requestedMax) return { body: text, bytesOmitted: 0, artifactRef: ref };
  const headBudget = Math.min(
    options.headBytes ?? TOOL_RESULT_HEAD_BYTES,
    Math.max(requestedMax, byteLength(truncationMarker(total, ref))),
  );
  const tailBudget = Math.min(
    options.tailBytes ?? TOOL_RESULT_TAIL_BYTES,
    Math.max(requestedMax, byteLength(truncationMarker(total, ref))),
  );
  const { head, tail } = splitHeadTail(text, headBudget, tailBudget);
  let headPart = head;
  let tailPart = tail;
  let body = "";
  let omitted = total;
  // At most one recompute per trimmed side plus the initial pass: trimming can only grow
  // the omitted region, so the evidence note never shrinks and the loop settles.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    omitted = total - byteLength(headPart) - byteLength(tailPart);
    const marker = truncationMarker(
      omitted,
      ref,
      omittedEvidence(text, headPart, tailPart, options.evidenceMarkers),
    );
    const maxBytes = Math.max(requestedMax, byteLength(marker));
    body = headPart + marker + tailPart;
    let overflow = byteLength(body) - maxBytes;
    if (overflow <= 0) return { body, bytesOmitted: omitted, artifactRef: ref };

    const tailBefore = tailPart;
    const tailCodePoints = Array.from(tailPart);
    const keepTail = consumeBackward(
      tailCodePoints,
      tailCodePoints.length,
      0,
      Math.max(0, byteLength(tailPart) - overflow),
    );
    tailPart = tailCodePoints.slice(keepTail.start).join("");
    body = headPart + marker + tailPart;
    overflow = byteLength(body) - maxBytes;
    if (overflow > 0) {
      const headBefore = headPart;
      const headCodePoints = Array.from(headPart);
      const keepHead = consumeForward(
        headCodePoints,
        0,
        Math.max(0, byteLength(headPart) - overflow),
      );
      headPart = headCodePoints.slice(0, keepHead.next).join("");
      // Neither side could give up another byte: the marker (or requested cap) is the
      // floor and the existing contract returns the best bounded body rather than throw.
      if (headPart === headBefore && tailPart === tailBefore) break;
    }
  }
  omitted = total - byteLength(headPart) - byteLength(tailPart);
  return { body, bytesOmitted: omitted, artifactRef: ref };
}

/**
 * Bound by both the inline byte ceiling and an injected model tokenizer. The byte
 * cap remains authoritative when no estimator is available; when both are
 * available, reduce retained text until the emitted marker and payload fit, and
 * split the shrinking byte budget at the configured head/tail ratio rather than the
 * default one.
 */
export function buildTokenBoundedResult(
  text: string,
  ref: ArtifactRef | null,
  options: {
    inlineMaxBytes: number;
    inlineMaxTokens: number;
    /** Bytes the caller configured for the head; the byte budget is split in this ratio. */
    headBytes: number;
    /** Bytes the caller configured for the tail; the byte budget is split in this ratio. */
    tailBytes: number;
    estimateTokens: (text: string) => number;
    /** Evidence markers whose omitted matches the final marker counts. */
    evidenceMarkers?: readonly string[];
  },
): BoundedText {
  const estimate = (value: string): number => {
    const tokens = options.estimateTokens(value);
    if (!Number.isFinite(tokens) || tokens < 0) {
      throw new RangeError("tool-result token estimator returned an invalid count");
    }
    return tokens;
  };
  const total = byteLength(text);
  if (total <= options.inlineMaxBytes && estimate(text) <= options.inlineMaxTokens) {
    return { body: text, bytesOmitted: 0, artifactRef: ref };
  }

  const marker = truncationMarker(total, ref);
  if (byteLength(marker) > options.inlineMaxBytes || estimate(marker) > options.inlineMaxTokens) {
    throw new RangeError("tool-result limits are too small for the omission marker");
  }

  // The configured head/tail ratio survives the shrinking byte budget. A zero total
  // is impossible from validated settings (the rule keeps at least one byte), but the
  // function is also called directly; the guard keeps the arithmetic truthful there.
  const retained = options.headBytes + options.tailBytes;
  let byteBudget = options.inlineMaxBytes;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const headBudget = retained === 0 ? 0 : Math.floor(byteBudget * (options.headBytes / retained));
    const candidate = buildBoundedResult(text, ref, {
      inlineMaxBytes: byteBudget,
      headBytes: headBudget,
      tailBytes: Math.max(0, byteBudget - headBudget),
      ...(options.evidenceMarkers === undefined
        ? {}
        : { evidenceMarkers: options.evidenceMarkers }),
    });
    const candidateTokens = estimate(candidate.body);
    if (
      byteLength(candidate.body) <= options.inlineMaxBytes &&
      candidateTokens <= options.inlineMaxTokens
    ) {
      return candidate;
    }

    const nextBudget = Math.floor(byteBudget * (options.inlineMaxTokens / candidateTokens) * 0.8);
    if (nextBudget >= byteBudget) break;
    byteBudget = Math.max(0, nextBudget);
  }

  return {
    body: truncationMarker(total, ref, omittedEvidence(text, "", "", options.evidenceMarkers)),
    bytesOmitted: total,
    artifactRef: ref,
  };
}

/**
 * One byte window of artifact text: offsets are UTF-8 bytes, the window never splits
 * a code point. A requested offset inside a code point snaps **forward** to the next
 * boundary: the envelope reports only `startBytes`/`endBytes`, so a window that
 * started before the request could be resumed at an offset that repeats itself.
 */
export function byteWindow(
  text: string,
  offsetBytes: number,
  limitBytes: number,
): { content: string; startBytes: number; endBytes: number } {
  const codePoints = Array.from(text);
  let startIndex = 0;
  let startBytes = 0;
  while (startIndex < codePoints.length && startBytes < offsetBytes) {
    startBytes += byteLength(codePoints[startIndex] ?? "");
    startIndex += 1;
  }
  const limitRun = consumeForward(codePoints, startIndex, limitBytes);
  return {
    content: codePoints.slice(startIndex, limitRun.next).join(""),
    startBytes,
    endBytes: startBytes + limitRun.bytes,
  };
}
