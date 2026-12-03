import {
  composeBaseline,
  createInstructionState,
  instructionsConfigForWindow,
  reconcileInstructions,
  type AgentInstructionsConfig,
  type InstructionChange,
  type InstructionSource,
  type InstructionState,
  type UserGlobalRoot,
} from "@durable-agents/host-agent-instructions";
import type { Conversation, JsonObject } from "@earendil-works/pi-durable";
import {
  contextEntryText,
  contextSurfaceOf,
  SOURCED_CONTEXT_KIND,
  type ContextTextEntry,
  type SourcedContextDraft,
  type SourcedContextWriter,
} from "./admission.js";

const INSTRUCTIONS_SOURCE = "agent-instructions";
const INSTRUCTIONS_PRODUCER = "workspace";
const INSTRUCTIONS_FORM = "instructions";
/** The writer coalescing key for the one pending instructions message. */
const INSTRUCTIONS_KEY = "instructions";

export interface InstructionsContextOptions {
  readonly config: AgentInstructionsConfig;
  /** User-global roots in precedence order (local app data first, then the shared agents home). */
  readonly userGlobalRoots: readonly UserGlobalRoot[];
  readonly writer: SourcedContextWriter;
  readonly onReport?: (error: unknown) => void;
  /**
   * The session's selected model context window, or undefined when it has none. The
   * configured budget is the fallback; a known window scales it per compose (AL-3).
   */
  readonly sessionWindow: (sessionId: string) => Promise<number | undefined>;
}

/**
 * The agent-instructions consumer: discovery/render/state live in
 * `@durable-agents/host-agent-instructions`; this class owns the durable side - when to
 * compose, how the one pending message coalesces, and the guard fallback text.
 *
 * The durable messages are the truth (resume reconstructs from the active surface). The
 * process state is per session, holds no prose, and is dropped on restart. A touch
 * reconcile runs serialized per session; its failures are reported by the caller and never
 * fail the tool. The submit path is loud: a discovery/IO failure fails the submit before the
 * run starts (L7).
 */
export class InstructionsContext {
  readonly #options: InstructionsContextOptions;
  readonly #states = new Map<string, InstructionState>();
  /** Last baseline text (or null: derived, none applies) for the request-fallback guard. */
  readonly #requiredBaseline = new Map<string, string | null>();
  readonly #tails = new Map<string, Promise<void>>();

  constructor(options: InstructionsContextOptions) {
    this.#options = options;
  }

  /** The submit-path compose: a baseline when missing/incompatible, plus offline changes. */
  ensureBeforeSubmit(conversation: Conversation, cwd: string): Promise<void> {
    return this.#serialize(String(conversation.id), () => this.#compose(conversation, cwd, []));
  }

  /** The touch-path compose: descendant scopes of the touched paths are probed too. */
  touched(conversation: Conversation, cwd: string, touchedPaths: readonly string[]): Promise<void> {
    return this.#serialize(String(conversation.id), () =>
      this.#compose(conversation, cwd, touchedPaths),
    );
  }

  /**
   * The exact baseline text a mid-run compaction fallback must re-inject, or undefined when
   * no instructions apply. Cached from the last visible/admitted baseline; derived once per
   * session from the active surface (and a transient compose when a resumed run finds no
   * visible baseline before any submit re-armed it).
   */
  async requiredText(conversation: Conversation, cwd: string): Promise<string | undefined> {
    const sessionId = String(conversation.id);
    const cached = this.#requiredBaseline.get(sessionId);
    if (cached !== undefined) return cached ?? undefined;
    const durable = await this.#options.writer.visible(conversation);
    const pending = this.#options.writer.pendingEntries(sessionId, [INSTRUCTIONS_KEY]);
    const visible = [...durable, ...pending];
    const visibleText = newestInstructionBaselineText(visible);
    if (visibleText !== undefined) {
      this.#requiredBaseline.set(sessionId, visibleText);
      return visibleText;
    }
    try {
      const queued = this.#pendingSource(sessionId);
      const message = await composeBaseline({
        input: await this.#loadInput(sessionId, cwd),
        visible: durable,
        pending: queued === undefined ? [] : [queued],
        state: createInstructionState(),
      });
      if (message === undefined) {
        this.#requiredBaseline.set(sessionId, null);
        return undefined;
      }
      this.#requiredBaseline.set(sessionId, message.text);
      return message.text;
    } catch (error) {
      this.#options.onReport?.(error);
      return undefined;
    }
  }

  async #compose(
    conversation: Conversation,
    cwd: string,
    touchedPaths: readonly string[],
  ): Promise<void> {
    const sessionId = String(conversation.id);
    // Two passes at most: the second only runs when a boundary placed the queued
    // instructions write between this compose's visibility read and the coalescing
    // withdrawal (F4). The writer then refuses the stale pre-merged draft, and this pass
    // recomposes against the now-visible surface and admits only genuinely new transitions.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const state = this.#stateFor(sessionId);
      const durable = await this.#options.writer.visible(conversation);
      // A queued write is not visible to `conversation.context()`; its typed source is
      // passed as the pending tail so a second compose inside one live run sees the already
      // admitted transitions and only returns genuinely new ones (no stacked deltas, no
      // duplicate baseline).
      const queuedSource = this.#pendingSource(sessionId);
      const pending = queuedSource === undefined ? [] : [queuedSource];
      const input = await this.#loadInput(sessionId, cwd);
      const message =
        touchedPaths.length === 0
          ? await composeBaseline({ input, visible: durable, pending, state })
          : await reconcileInstructions({
              input,
              visible: durable,
              pending,
              touchedPaths,
              state,
            });
      this.#rememberBaseline(sessionId, durable);
      if (message === undefined) return;
      const queued = this.#options.writer.pendingDraft(sessionId, INSTRUCTIONS_KEY);
      const draft: PendingMessage =
        queued === undefined
          ? { text: message.text, source: message.source }
          : {
              // One pending instructions write per session: keep the queued blocks and append
              // only the new transitions, exactly upstream's baseline block + dynamic block shape.
              text: `${queued.draft.text}\n\n${message.text}`,
              source: mergeInstructionSources(pendingSourceOf(queued.draft), message.source),
            };
      const admission = await this.#options.writer.admit(
        conversation,
        {
          source: INSTRUCTIONS_SOURCE,
          producer: INSTRUCTIONS_PRODUCER,
          text: draft.text,
          timestamp: Date.now(),
          data: instructionDataOf(draft.source),
        },
        { coalesceKey: INSTRUCTIONS_KEY, surface: contextSurfaceOf(durable) },
      );
      if (admission === undefined) continue;
      if (draft.source.baseline === true) {
        this.#requiredBaseline.set(sessionId, draft.text);
      } else {
        this.#rememberBaseline(sessionId, durable);
      }
      return;
    }
    // A boundary kept winning: no stale draft was admitted (no duplicate block); the same
    // reconcile runs again on the next submit or touch.
  }

  /** The typed source of the pending instructions write, when one is still queued. */
  #pendingSource(sessionId: string): InstructionSource | undefined {
    const queued = this.#options.writer.pendingDraft(sessionId, INSTRUCTIONS_KEY);
    return queued === undefined ? undefined : pendingSourceOf(queued.draft);
  }

  /** Records the newest baseline text the surface shows (durable entry or pending write). */
  #rememberBaseline(sessionId: string, durable: readonly ContextTextEntry[]): void {
    const pending = this.#options.writer.pendingEntries(sessionId, [INSTRUCTIONS_KEY]);
    const text = newestInstructionBaselineText([...durable, ...pending]);
    if (text !== undefined) this.#requiredBaseline.set(sessionId, text);
  }

  /**
   * The load input for one compose. The budget is the configured one copied at the
   * session's selected model window; an unknown window keeps the configured budget, and
   * the configured object is never mutated (the app shares one frozen default).
   */
  async #loadInput(sessionId: string, cwd: string) {
    return {
      cwd,
      // The local session is created into its workspace root and its cwd never moves, so the
      // discovery clamp and the symlink containment boundary are the same directory.
      workspaceRoot: cwd,
      config: instructionsConfigForWindow(
        this.#options.config,
        await this.#options.sessionWindow(sessionId),
      ),
      userGlobalRoots: this.#options.userGlobalRoots,
    };
  }

  #stateFor(sessionId: string): InstructionState {
    const existing = this.#states.get(sessionId);
    if (existing !== undefined) return existing;
    const state = createInstructionState();
    this.#states.set(sessionId, state);
    return state;
  }

  /** One compose per session at a time: the second sees the first's pending admission. */
  #serialize<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(sessionId) ?? Promise.resolve();
    const result = previous.then(run, run);
    this.#tails.set(
      sessionId,
      result.then(
        () => undefined,
        () => undefined,
      ),
    );
    return result;
  }
}

interface PendingMessage {
  readonly text: string;
  readonly source: InstructionSource;
}

/** The newest visible agent-instructions baseline text in an active surface. */
function newestInstructionBaselineText(entries: readonly ContextTextEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== SOURCED_CONTEXT_KIND) continue;
    const data = entry.data;
    if (typeof data !== "object" || data === null || Array.isArray(data)) continue;
    const record = data as Record<string, unknown>;
    if (record["source"] !== INSTRUCTIONS_SOURCE || record["baseline"] !== true) continue;
    return contextEntryText(entry);
  }
  return undefined;
}

/** The typed durable data of one instruction source (PLAN Data shapes / upstream B6). */
function instructionDataOf(source: InstructionSource): JsonObject {
  return {
    form: INSTRUCTIONS_FORM,
    ...(source.baseline === true ? { baseline: true } : {}),
    ...(source.baselineIdentity === undefined ? {} : { baselineIdentity: source.baselineIdentity }),
    changes: source.changes.map((change) => ({
      action: change.action,
      scope: change.scope,
      path: change.path,
      ...(change.digest === undefined ? {} : { digest: change.digest }),
    })),
  };
}

/** Rebuild one pending draft's typed source from its stored entry data. */
function pendingSourceOf(draft: SourcedContextDraft): InstructionSource {
  const data = draft.data ?? {};
  const changes = Array.isArray(data["changes"])
    ? (data["changes"] as readonly unknown[]).flatMap(parseChange)
    : [];
  return {
    kind: "agent-instructions",
    form: "instructions",
    ...(data["baseline"] === true ? { baseline: true } : {}),
    ...(typeof data["baselineIdentity"] === "string"
      ? { baselineIdentity: data["baselineIdentity"] }
      : {}),
    changes,
  };
}

function parseChange(value: unknown): readonly InstructionChange[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const action = record["action"];
  const scope = record["scope"];
  const path = record["path"];
  if (
    (action !== "set" && action !== "replace" && action !== "remove") ||
    typeof scope !== "string" ||
    typeof path !== "string"
  ) {
    return [];
  }
  const digest = record["digest"];
  return [
    {
      action,
      scope,
      path,
      ...(typeof digest === "string" ? { digest } : {}),
    },
  ];
}

/** Merge a queued message's source with the new transitions (baseline flags survive). */
function mergeInstructionSources(
  pending: InstructionSource,
  next: InstructionSource,
): InstructionSource {
  const changes = [...pending.changes, ...next.changes];
  if (next.baseline === true) {
    return {
      kind: "agent-instructions",
      form: "instructions",
      baseline: true,
      ...(next.baselineIdentity === undefined ? {} : { baselineIdentity: next.baselineIdentity }),
      changes,
    };
  }
  if (pending.baseline === true) {
    return {
      kind: "agent-instructions",
      form: "instructions",
      baseline: true,
      ...(pending.baselineIdentity === undefined
        ? {}
        : { baselineIdentity: pending.baselineIdentity }),
      changes,
    };
  }
  return { kind: "agent-instructions", form: "instructions", changes };
}
