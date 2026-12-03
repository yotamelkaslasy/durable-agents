import {
  renderCatalogSectionText,
  type SkillSummary,
  type Skills,
} from "@durable-agents/host-skills";
import type { Conversation } from "@earendil-works/pi-durable";
import {
  contextEntryText,
  contextSurfaceOf,
  SOURCED_CONTEXT_KIND,
  type ContextTextEntry,
  type SourcedContextWriter,
} from "./admission.js";

/**
 * `skill-catalog`: the model-facing catalog of this session's skills, admitted as a
 * sourced context record before the user entry.
 *
 * Upstream (DSH) commits the catalog as a durable user-role `<system-reminder>` and
 * republishes it when its digest changes; this host rendered it as a Pi prompt section
 * instead (plan D3), which kept it out of the sourced-context stream and so out of the
 * transcript's context rows. The catalog is a context again: one durable record per
 * change, refreshed on submit when discovery reports a different list, restored by the
 * required-context guard when a compaction removed it.
 *
 * Discovery runs on the host filesystem (the session jail cannot read the user-level
 * roots), so the render is async and reads the plan's stat-cached snapshot. An
 * incomplete observation keeps the last complete catalog per cwd.
 */

/** The typed source, producer and form the transcript and the guard read. */
export const SKILL_CATALOG_SOURCE = "skill-catalog";
const SKILL_CATALOG_PRODUCER = "host";
const SKILL_CATALOG_FORM = "catalog";
/** The writer coalescing key for the one pending catalog message. */
const SKILL_CATALOG_KEY = "skill-catalog";

/** The catalog's own byte budget; generous, since a description is capped at 500. */
const SKILL_CATALOG_MAX_BYTES = 32_768;
const TRUNCATION_NOTICE = "\n[Skill catalog truncated at the context limit.]";

/** The catalog is an instruction record, not reader speech: mark it like the instructions. */
const REMINDER_OPEN = "<system-reminder>\n";
/**
 * A re-admitted catalog appends rather than rewriting the durable history (the writer has
 * no replacement for a visible record), so the text says which copy is current - the same
 * supersession sentence the runtime snapshot carries.
 */
const SUPERSESSION = "This catalog supersedes earlier skill catalogs in this conversation.\n\n";
const REMINDER_CLOSE = "\n</system-reminder>";

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function takeUtf8Prefix(text: string, maxBytes: number): string {
  let bytes = 0;
  let result = "";
  for (const character of text) {
    const characterBytes = byteLength(character);
    if (bytes + characterBytes > maxBytes) break;
    result += character;
    bytes += characterBytes;
  }
  return result;
}

function boundCatalog(text: string, maxBytes: number): string {
  if (byteLength(text) <= maxBytes) return text;
  const budget = maxBytes - byteLength(TRUNCATION_NOTICE);
  return `${takeUtf8Prefix(text, budget)}${TRUNCATION_NOTICE}`;
}

/** One composed catalog: the model-facing text and the skills it lists. */
interface ComposedCatalog {
  readonly text: string;
  readonly names: readonly string[];
}

/**
 * One composition attempt. `complete` distinguishes "this session has no skills" (a fact,
 * admitted so a removed list stops being visible) from "discovery failed and there is no
 * last good catalog" (unknown, admitted nothing).
 */
interface ComposeResult {
  readonly complete: boolean;
  readonly catalog?: ComposedCatalog;
}

export interface SkillCatalogContextOptions {
  /** The one discovery provider the `skill` tool also reads. */
  readonly skills: Skills;
  readonly writer: SourcedContextWriter;
  readonly onReport?: (error: unknown) => void;
}

/**
 * The catalog's durable side: when to compose, how one pending message coalesces, and the
 * required text the request fallback re-injects. Discovery and rendering stay in
 * `@durable-agents/host-skills`; this class owns the commit.
 */
export class SkillCatalogContext {
  readonly #options: SkillCatalogContextOptions;
  /** Last complete catalog per cwd: an incomplete observation must not erase it. */
  readonly #lastGood = new Map<string, ComposedCatalog | undefined>();
  /** The text each session last required (or null: no catalog), for the guard fallback. */
  readonly #required = new Map<string, string | null>();

  constructor(options: SkillCatalogContextOptions) {
    this.#options = options;
  }

  /**
   * The submit-path ensure: admit the catalog when the active surface has no record of it
   * or its text changed. Two passes at most, like the runtime snapshot: the second only
   * runs when a boundary placed the queued write between the visibility read and the
   * coalescing withdrawal (F4).
   */
  async ensure(conversation: Conversation, cwd: string | undefined): Promise<string | undefined> {
    const sessionId = String(conversation.id);
    const composed = await this.#compose(cwd);
    this.#required.set(sessionId, composed.catalog?.text ?? null);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const entries = await this.#options.writer.visible(conversation);
      const visible = newestCatalogText(entries);
      const text = composed.catalog?.text ?? emptyCatalogText(composed.complete, visible);
      if (text === undefined) return undefined;
      if (visible === text) return composed.catalog?.text;
      const admission = await this.#options.writer.admit(
        conversation,
        {
          source: SKILL_CATALOG_SOURCE,
          producer: SKILL_CATALOG_PRODUCER,
          text,
          timestamp: Date.now(),
          data: { form: SKILL_CATALOG_FORM, skills: [...(composed.catalog?.names ?? [])] },
        },
        { coalesceKey: SKILL_CATALOG_KEY, surface: contextSurfaceOf(entries) },
      );
      if (admission !== undefined) return composed.catalog?.text;
    }
    // A boundary kept winning: the required text still reaches the request-fallback guard,
    // and the next submit re-ensures the catalog.
    return composed.catalog?.text;
  }

  /**
   * The exact text the request fallback must re-inject, or undefined when this cwd has no
   * catalog. Never throws: this port runs inside request preparation.
   */
  async requiredText(
    conversation: Conversation,
    cwd: string | undefined,
  ): Promise<string | undefined> {
    const sessionId = String(conversation.id);
    const cached = this.#required.get(sessionId);
    if (cached !== undefined) return cached ?? undefined;
    try {
      const entries = await this.#options.writer.visible(conversation);
      const text = newestCatalogText(entries) ?? (await this.#compose(cwd)).catalog?.text;
      this.#required.set(sessionId, text ?? null);
      return text;
    } catch (error) {
      this.#options.onReport?.(error);
      return undefined;
    }
  }

  /** The model-facing catalog for one cwd, bounded and last-good-guarded. */
  async #compose(cwd: string | undefined): Promise<ComposeResult> {
    const key = cwd === undefined ? "" : cwd;
    const snapshot = await this.#options.skills.snapshot(cwd === undefined ? {} : { cwd });
    // A partial observation is usable but not authoritative: it never replaces the last
    // complete catalog, and a cwd with none yet contributes nothing.
    if (!snapshot.complete) return { complete: false, ...optionalCatalog(this.#lastGood.get(key)) };
    const modelInvocable: readonly SkillSummary[] = snapshot.skills.filter(
      (skill) => skill.invocation.modelInvocable,
    );
    // The composer's `/name` gesture invokes a skill directly, so the catalog states it.
    const rendered = renderCatalogSectionText(modelInvocable, { userInvocation: true });
    if (rendered === undefined) {
      this.#lastGood.set(key, undefined);
      return { complete: true };
    }
    // The budget is the whole record's: the framing and the supersession line are charged
    // to it, and the closing tag always survives truncation.
    const frame = `${REMINDER_OPEN}${SUPERSESSION}`;
    const composed: ComposedCatalog = {
      text: `${frame}${boundCatalog(rendered, SKILL_CATALOG_MAX_BYTES - byteLength(frame) - byteLength(REMINDER_CLOSE))}${REMINDER_CLOSE}`,
      names: modelInvocable.map((skill) => skill.name),
    };
    this.#lastGood.set(key, composed);
    return { complete: true, catalog: composed };
  }
}

/** Spreads an optional catalog into a result without an explicit undefined field. */
function optionalCatalog(catalog: ComposedCatalog | undefined): {
  readonly catalog?: ComposedCatalog;
} {
  return catalog === undefined ? {} : { catalog };
}

/** The empty-state record: something must replace a list this session no longer has. */
const EMPTY_CATALOG_TEXT = `${REMINDER_OPEN}${SUPERSESSION}No skills are available in this session.${REMINDER_CLOSE}`;

/**
 * The text to admit when the composition found no skills: the empty-state record only when
 * discovery was complete AND a catalog is currently visible. An unknown observation never
 * erases what the model can see.
 */
function emptyCatalogText(complete: boolean, visible: string | undefined): string | undefined {
  return complete && visible !== undefined ? EMPTY_CATALOG_TEXT : undefined;
}

/** The newest visible skill-catalog text in an active surface. */
function newestCatalogText(entries: readonly ContextTextEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== SOURCED_CONTEXT_KIND) continue;
    const data = entry.data;
    if (typeof data !== "object" || data === null || Array.isArray(data)) continue;
    const record = data as Record<string, unknown>;
    if (
      record["source"] !== SKILL_CATALOG_SOURCE ||
      record["producer"] !== SKILL_CATALOG_PRODUCER ||
      record["form"] !== SKILL_CATALOG_FORM
    ) {
      continue;
    }
    return contextEntryText(entry);
  }
  return undefined;
}
