import type { Conversation } from "@earendil-works/pi-durable";
import { renderSkillContent, type Skills } from "@durable-agents/host-skills";
import type { SessionContext, SessionRuntime } from "./definition.js";

/** The durable entry kind that carries one user-invoked skill. */
export const SKILL_INVOCATION_KIND = "da.skill-invocation";
/** The `data.source` of an invocation entry: it came from a skill definition. */
export const SKILL_INVOCATION_SOURCE = "skill";
/** The `data.producer` of an invocation entry: the reader's `/name` gesture. */
export const SKILL_INVOCATION_PRODUCER = "user-invocation";
/** The context form of the injected content: instructions the model should follow. */
export const SKILL_INVOCATION_FORM = "instructions";

/**
 * A whitespace-bounded `/name` token anywhere in the text, the same grammar the
 * skill name uses. A second `/` or a non-boundary character breaks the match, so
 * file paths (`/usr/bin`) and fractions (`5/8`) stay ordinary prose.
 */
const SKILL_GESTURE = /(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g;

/**
 * The candidate skill names one submitted text addresses, deduplicated first-seen.
 * Detection only: the names are unvalidated against the registry.
 * @param text - the submitted prompt text, never attachments or prior context.
 * @returns candidate names in first-seen order.
 */
export function skillGestureNames(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(SKILL_GESTURE)) {
    const name = match[2];
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * Commits one durable `da.skill-invocation` entry per user-invocable skill the
 * submitted text names, in first-seen order, before the submission appends its own
 * `pi.user` entry. Unknown and non-user-invocable names stay ordinary prose. The
 * model-visible content is the same canonical `<skill_content>` block the `skill`
 * tool returns, so both load paths agree.
 *
 * @param runtime - the opened harness the commit goes through.
 * @param conversation - the conversation the text was submitted to.
 * @param text - the submitted text only; the gesture boundary scans no other source.
 * @param cwd - the session's fixed cwd; undefined reads the user-level roots only.
 * @param context - the host's background invocation context.
 * @param skills - the host's one skills instance.
 * @returns the accepted skill names, in commit order.
 */
export async function appendSkillInvocations(
  runtime: SessionRuntime,
  conversation: Conversation,
  text: string,
  cwd: string | undefined,
  context: SessionContext,
  skills: Skills,
): Promise<readonly string[]> {
  const names = skillGestureNames(text);
  if (names.length === 0) return [];
  const lookup = cwd === undefined ? {} : { cwd };
  const accepted: string[] = [];
  // One observed instant for the whole batch: the entries are one gesture set, and
  // the list's order is the commit order, not a clock.
  const timestamp = Date.now();
  for (const name of names) {
    const definition = await skills.get(name, lookup);
    // The policy check sits on the loaded definition, the single lookup that
    // produces what is actually injected.
    if (definition === undefined || !definition.invocation.userInvocable) continue;
    await runtime.commit(
      (tx) =>
        tx.appendEntry(conversation.id, {
          kind: SKILL_INVOCATION_KIND,
          model: [{ role: "user", content: renderSkillContent(definition), timestamp }],
          data: {
            source: SKILL_INVOCATION_SOURCE,
            producer: SKILL_INVOCATION_PRODUCER,
            name,
            form: SKILL_INVOCATION_FORM,
          },
        }),
      context,
    );
    accepted.push(name);
  }
  return accepted;
}
