import {
  renderContextSections,
  renderContextSnapshot,
  type PromptAssembly,
  type PromptRegistry,
} from "@durable-agents/host-system-prompt";
import type { Conversation } from "@earendil-works/pi-durable";
import {
  contextEntryText,
  contextSurfaceOf,
  SOURCED_CONTEXT_KIND,
  type ContextTextEntry,
  type SourcedContextWriter,
} from "./admission.js";

const RUNTIME_CONTEXT_SOURCE = "runtime-context";
const RUNTIME_CONTEXT_PRODUCER = "host";
const RUNTIME_CONTEXT_FORM = "snapshot";
/** The writer coalescing key for the required runtime snapshot message. */
const RUNTIME_CONTEXT_KEY = "runtime-context";

export interface RuntimeContextSnapshotOptions {
  readonly prompt: PromptRegistry;
  readonly writer: SourcedContextWriter;
}

/**
 * The required runtime-context snapshot: every registered prompt context for one session,
 * rendered into one durable user message. The required working-directory line lives here -
 * never in the system prompt (F2/P14) - with upstream supersession preamble and one
 * attribution entry (`sections`) per context.
 *
 * "Required" locally means re-ensured: before every submit the host checks the ACTIVE
 * surface and admits the snapshot again when a compaction removed it, and the request
 * fallback guard re-injects the exact text when a mid-run compaction removed it (P19).
 * An unchanged snapshot is not repeated.
 */
export class RuntimeContextSnapshot {
  readonly #options: RuntimeContextSnapshotOptions;

  constructor(options: RuntimeContextSnapshotOptions) {
    this.#options = options;
  }

  /** The assembly the prompt carrier also renders: one call, host-owned input. */
  assemble(sessionId: string, cwd: string | undefined): Promise<PromptAssembly> {
    return this.#options.prompt.assemble({
      sessionId,
      ...(cwd === undefined ? {} : { cwd }),
    });
  }

  /** The exact required snapshot text for the current directory (request-fallback input). */
  async requiredText(sessionId: string, cwd: string | undefined): Promise<string | undefined> {
    const text = renderContextSnapshot(await this.assemble(sessionId, cwd));
    return text.length === 0 ? undefined : text;
  }

  /**
   * The text of the newest committed runtime snapshot the active surface still holds, or
   * `undefined` when it holds none.
   *
   * The request-fallback guard re-injects this durable text, never a fresh render. A host
   * that restarted must restore what the log committed: the Web GUI URL falls back to the
   * configured origin until a page reconnects, so a render taken now can differ from the
   * committed text and would make the required message look absent on every request of the
   * resumed run (P19).
   */
  async committedText(conversation: Conversation): Promise<string | undefined> {
    return newestRuntimeSnapshotText(await this.#options.writer.visible(conversation));
  }

  /**
   * Ensure the required snapshot is visible in the ACTIVE surface, admitting it through
   * write admission when it is missing. Resolves with the snapshot text (undefined when no
   * context is registered, i.e. no effective cwd).
   */
  async ensure(conversation: Conversation, cwd: string | undefined): Promise<string | undefined> {
    const sessionId = String(conversation.id);
    const assembly = await this.assemble(sessionId, cwd);
    const text = renderContextSnapshot(assembly);
    if (text.length === 0) return undefined;
    const sections = renderContextSections(assembly).map((section) => ({ name: section.name }));
    // Two passes at most: the second only runs when a boundary placed a queued snapshot
    // between the visibility read and the coalescing withdrawal (F4). It then sees the old
    // snapshot visible and either stops (same cwd) or admits the genuinely changed text.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const entries = await this.#options.writer.visible(conversation);
      if (newestRuntimeSnapshotText(entries) === text) return text;
      const admission = await this.#options.writer.admit(
        conversation,
        {
          source: RUNTIME_CONTEXT_SOURCE,
          producer: RUNTIME_CONTEXT_PRODUCER,
          text,
          timestamp: Date.now(),
          data: { form: RUNTIME_CONTEXT_FORM, sections },
        },
        { coalesceKey: RUNTIME_CONTEXT_KEY, surface: contextSurfaceOf(entries) },
      );
      if (admission !== undefined) return text;
    }
    // A boundary kept winning: no duplicate was admitted, the required text still reaches
    // the request-fallback guard, and the next submit re-ensures the snapshot.
    return text;
  }
}

/** The newest visible runtime snapshot text in an active surface. */
function newestRuntimeSnapshotText(entries: readonly ContextTextEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== SOURCED_CONTEXT_KIND) continue;
    const data = entry.data;
    if (typeof data !== "object" || data === null || Array.isArray(data)) continue;
    const record = data as Record<string, unknown>;
    if (
      record["source"] !== RUNTIME_CONTEXT_SOURCE ||
      record["producer"] !== RUNTIME_CONTEXT_PRODUCER ||
      record["form"] !== RUNTIME_CONTEXT_FORM
    ) {
      continue;
    }
    return contextEntryText(entry);
  }
  return undefined;
}
