import { DEFAULT_TOOL_RESULT_SETTINGS } from "@durable-agents/contracts";

/**
 * The tool-result boundary's measurements, derived from the contract's
 * `DEFAULT_TOOL_RESULT_SETTINGS` so the numbers have one home: the settings
 * document's `toolResults` section.
 */

/** A result at or under this many UTF-8 bytes passes through untouched. */
export const TOOL_RESULT_INLINE_MAX_BYTES = DEFAULT_TOOL_RESULT_SETTINGS.inlineMaxBytes;

/** Bytes kept at the head of a bounded result. */
export const TOOL_RESULT_HEAD_BYTES = DEFAULT_TOOL_RESULT_SETTINGS.headBytes;

/** Bytes kept at the tail of a bounded result. */
export const TOOL_RESULT_TAIL_BYTES = DEFAULT_TOOL_RESULT_SETTINGS.tailBytes;

/** One `read_tool_output` call returns at most this many bytes. */
export const ARTIFACT_READ_MAX_BYTES = 24_000;

/** An artifact id is opaque: exactly sixteen lowercase hex characters, nothing else. */
export const ARTIFACT_ID_PATTERN = /^[a-f0-9]{16}$/;

/**
 * The fixed evidence markers an omission marker counts. They are matched literally,
 * case-sensitively, one match per line, and are never called failures: a matched line
 * is evidence that the omitted region contains it, not a verdict about the run.
 */
export const RESULT_EVIDENCE_MARKERS = ["# SKIP", "not ok", "ℹ fail"] as const;

/**
 * The bounded result kinds whose omitted region gets an evidence count. A shell or job
 * result is a command transcript where a skipped/failed test line is actionable; other
 * results (a file read, a JSON payload) have no such marker vocabulary.
 */
export const RESULT_EVIDENCE_TOOL_NAMES = ["bash", "job_output"] as const;

/** A `read_tool_output` query returns at most this many matching lines unless asked for fewer. */
export const ARTIFACT_SEARCH_DEFAULT_MATCHES = 20;

/** The largest match count one query may request. */
export const ARTIFACT_SEARCH_MAX_MATCHES = 50;

/** One matching line's text is clipped to this many UTF-8 bytes. */
export const ARTIFACT_SEARCH_MAX_LINE_BYTES = 400;
