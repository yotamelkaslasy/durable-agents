/**
 * The `/compact` command as a typed draft, ported from the reference's
 * `apps/web/src/features/ai/utils/compact-command.ts`.
 *
 * The reference renders an outcome sentence from its own compaction subsystem
 * (a server function that reports shadowed counts). This host has no such
 * outcome: `Session.compact` admits a durable task and the transcript's command
 * row reports it, so the only sentence here is the reference's refusal for a
 * command given arguments — its own copy, byte-identical
 * (`apps/web/src/features/ai/compaction/compaction-command-text.ts`).
 */

/** True when the whole trimmed draft is `/compact`, with or without arguments. */
export function isCompactCommandDraft(input: string): boolean {
  return /^\/compact(\s|$)/u.test(input.trim());
}

/** Everything after the command name. Non-empty is a refusal, not an instruction. */
export function compactCommandArguments(input: string): string {
  return input
    .trim()
    .replace(/^\/compact/u, "")
    .trim();
}

/** The reference's own words for a command given arguments. */
export const COMPACT_USAGE_TEXT = "Usage: /compact (no arguments)";
