import { AgentDoc } from "@earendil-works/pi-durable";
import type { Conversation, ConversationId, Cursor, JsonObject } from "@earendil-works/pi-durable";
import type { PromptRegistry } from "@durable-agents/host-system-prompt";
import type {
  AgentInstructionsConfig,
  UserGlobalRoot,
} from "@durable-agents/host-agent-instructions";
import type { Skills } from "@durable-agents/host-skills";
import type { Extension } from "@earendil-works/pi-durable";
import { contextSurfaceOf, SourcedContextWriter } from "./admission.js";
import { createCompactionFallbackExtension } from "./compaction-fallback.js";
import {
  lastMemorySnapshots,
  MEMORY_CONTEXT_FORM,
  MEMORY_CONTEXT_PRODUCER,
  MEMORY_CONTEXT_SOURCE,
  MEMORY_CONTEXT_STORES,
  memoryContextKey,
  memoryContextText,
  memorySnapshotOf,
  orderedMemoryTexts,
  type MemoryContextStore,
} from "./memory-context.js";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { InstructionsContext } from "./instructions-context.js";
import { InstructionPolicyInvalidError, readInstructionPolicy } from "./instruction-policy.js";
import { conversationId, readSessionModel } from "./lifecycle.js";
import { RuntimeContextSnapshot } from "./runtime-context.js";
import { SkillCatalogContext } from "./skill-catalog-context.js";
import { createTimeContextExtension, TimeContext } from "./time-context.js";

/** The sourced-context source of one repeat-call reminder. */
export const LOOP_HYGIENE_CONTEXT_SOURCE = "loop-hygiene";

/** The admission form of one repeat-call reminder; never `notice`, so it opens no Turn. */
export const LOOP_HYGIENE_CONTEXT_FORM = "loop-check";

/** The log page size the memory guard scans when a compaction moved the record away. */
const MEMORY_LOG_PAGE_SIZE = 100;

/** The structural record `admitLoopReminder` takes; `host-tools`' `RepeatCall` satisfies it. */
interface LoopReminder {
  readonly sessionId: string;
  readonly tool: string;
  readonly count: number;
  readonly text: string;
}

export interface HostConversationContextOptions {
  readonly runtime: SessionRuntime;
  /** The host background context: every durable read/write here uses it. */
  readonly context: SessionContext;
  /** The host prompt registry (sections render through Pi; contexts render here). */
  readonly prompt: PromptRegistry;
  readonly instructions: {
    readonly config: AgentInstructionsConfig;
    readonly userGlobalRoots: readonly UserGlobalRoot[];
  };
  /**
   * The selected model's context window, from the host's one session model catalog
   * (`SessionModelFacts.contextWindow`). The instruction budget scales from it; an unknown
   * window keeps the configured budget. Reading it here is not a second catalog: the app
   * passes the one catalog's read in.
   */
  readonly windowOf: (providerId: string, modelId: string) => number | undefined;
  /** The one discovery provider the `skill` tool also reads. */
  readonly skills: Skills;
  readonly onReport?: (error: unknown) => void;
  /**
   * The loop detector's structural reset port. The composition root's one
   * `LoopHygiene` instance satisfies it; this package imports no `host-tools` type.
   * Omitted by a host with no loop check.
   */
  readonly loopHygiene?: { reset(sessionId: string): void };
  /**
   * Prime sync prompt mirrors from durable documents before an assembly. A throw
   * fails the submit path; the request-fallback port reports it and continues.
   */
  readonly prime?: (sessionId: string) => Promise<void>;
}

/**
 * The host-session owner of model-visible runtime context: the agent-instructions
 * baseline/delta channel, the skill catalog, the required runtime snapshot (with the
 * working-directory line), and the visibility-aware time sample. It also serves the
 * request-fallback guard port: the exact user-message texts a mid-run compaction removed.
 *
 * The agent-instructions baseline/delta, the skill catalog and the required runtime
 * snapshot are admitted through {@link SourcedContextWriter} (Pi write admission) before
 * the user entry (the local ordering precedent, PLAN L4): instructions baseline first
 * (lower authority), then the catalog, then the runtime snapshot, then the direct prompt.
 *
 * The clock reading is the exception: it is sampled and committed at request preparation
 * by {@link TimeContext} (the Pi generation hook), after the human entry it prepares and
 * before the answer, so a queued submit's reading is never stale or out of order (M2).
 * Its client zone is recorded here at submit time because Pi has no durable seam for a
 * request-preparation contribution.
 */
export class HostConversationContext {
  readonly #options: HostConversationContextOptions;
  readonly #writer: SourcedContextWriter;
  readonly #instructions: InstructionsContext;
  readonly #snapshot: RuntimeContextSnapshot;
  readonly #catalog: SkillCatalogContext;
  readonly #time: TimeContext;
  /** The committed snapshot text the guard re-injects when a mid-run compaction removed it. */
  readonly #requiredSnapshots = new Map<string, string | null>();
  /**
   * The last snapshot text per memory store and session: written at admission, so a
   * compaction that replaces the record still guards exactly the text the log committed.
   */
  readonly #requiredMemory = new Map<string, ReadonlyMap<MemoryContextStore, string>>();
  readonly #conversations = new Map<string, Conversation>();

  constructor(options: HostConversationContextOptions) {
    this.#options = options;
    this.#writer = new SourcedContextWriter({
      runtime: options.runtime,
      context: options.context,
      ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
    });
    this.#instructions = new InstructionsContext({
      config: options.instructions.config,
      userGlobalRoots: options.instructions.userGlobalRoots,
      writer: this.#writer,
      sessionWindow: (sessionId) => this.#sessionWindow(sessionId),
      ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
    });
    this.#snapshot = new RuntimeContextSnapshot({ prompt: options.prompt, writer: this.#writer });
    this.#catalog = new SkillCatalogContext({
      skills: options.skills,
      writer: this.#writer,
      ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
    });
    this.#time = new TimeContext({
      runtime: options.runtime,
      context: options.context,
      ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
    });
  }

  /** Reports a context failure through the host channel (never throws). */
  report(error: unknown): void {
    this.#options.onReport?.(error);
  }

  /**
   * Clear one session's loop chain after reader input is admitted. Total and synchronous:
   * a missing port is a no-op and a throwing port is reported, never rethrown.
   */
  resetLoopHygiene(sessionId: string): void {
    try {
      this.#options.loopHygiene?.reset(sessionId);
    } catch (error) {
      this.report(error);
    }
  }

  /**
   * Admit one repeat-call reminder through the existing sourced-context writer. Silent for
   * an unknown session, an `unanswered` settlement and a `visible` rejection; the writer
   * reports a submit failure and this method swallows it. A reminder never fails the tool.
   */
  async admitLoopReminder(sessionId: string, repeat: LoopReminder): Promise<void> {
    try {
      const conversation = await this.#conversation(sessionId);
      if (conversation === undefined) return;
      await this.admitNotice(conversation, {
        source: LOOP_HYGIENE_CONTEXT_SOURCE,
        producer: "host",
        text: repeat.text,
        form: LOOP_HYGIENE_CONTEXT_FORM,
        data: { tool: repeat.tool, count: repeat.count },
      });
    } catch {
      // The writer already reports a submit failure; every other failure loses one
      // reminder silently and must not reach the tool result.
    }
  }

  /**
   * The submit-path ensure, in model order: agent instructions baseline (and any offline
   * changes) first, then the skill catalog, then the required runtime snapshot.
   * Visibility-aware: an unchanged visible baseline/catalog/snapshot is not repeated, and a
   * compaction re-arms all three. Failures are loud: the submit fails before any user entry
   * is placed (L7).
   */
  async ensureSessionContext(conversation: Conversation): Promise<void> {
    await this.#options.prime?.(String(conversation.id));
    const cwd = await this.#cwd(conversation.id);
    if ((await this.#instructionPolicy(conversation)) !== "omit") {
      await this.#instructions.ensureBeforeSubmit(conversation, cwd);
    }
    await this.#catalog.ensure(conversation, cwd);
    const snapshotText = await this.#snapshot.ensure(conversation, cwd);
    this.#requiredSnapshots.set(String(conversation.id), snapshotText ?? null);
  }

  /**
   * Records the client browser zone one submit carried, durably, before the input is
   * admitted; the request-preparation reading claims it when the entry is placed.
   */
  async recordSubmitZone(
    conversation: Conversation,
    requestId: string,
    clientTimeZone: unknown,
  ): Promise<void> {
    await this.#time.recordSubmitZone(String(conversation.id), requestId, clientTimeZone);
  }

  /** Drops a recorded zone whose input settled without ever being placed. */
  async forgetSubmitZone(conversation: Conversation, requestId: string): Promise<void> {
    await this.#time.forgetSubmitZone(String(conversation.id), requestId);
  }

  /**
   * The Pi generation extension that composes, commits and injects the clock reading at
   * request preparation. Installed beside the required-context guard; its port writes the
   * durable entry, so the injection is never unlogged.
   */
  timeContextExtension(): Extension {
    return createTimeContextExtension(this.#time);
  }

  /**
   * The Pi compaction extension: a blocking compaction whose summary route cannot complete
   * commits the deterministic checkpoint instead of failing the run. Installed once beside
   * the time-context extension; the registry keys an extension by name, so a second install
   * of the same name would replace this one rather than add a rung.
   */
  compactionFallbackExtension(): Extension {
    return createCompactionFallbackExtension();
  }

  /**
   * One successful read/write/edit touch: reconcile instructions for the canonical path.
   * Serialized in the consumer; a failure is reported and never fails the tool result. The
   * admission while a run is live queues and lands at the next boundary, which is the PTC
   * deferral (a nested Code Mode touch reaches the same wrapper and waits the same way).
   */
  async onFileTouched(sessionId: string, path: string): Promise<void> {
    try {
      const conversation = await this.#conversation(sessionId);
      if (conversation === undefined) return;
      if ((await this.#instructionPolicy(conversation)) === "omit") return;
      const cwd = await this.#cwd(conversation.id);
      await this.#instructions.touched(conversation, cwd, [path]);
    } catch (error) {
      if (error instanceof InstructionPolicyInvalidError) throw error;
      this.report(error);
    }
  }

  /**
   * The request-fallback guard port: the exact required user messages, in model order -
   * instructions baseline first, the skill catalog next, the committed memory snapshots,
   * the runtime snapshot last. Cheap on the steady path (cached from the last submit);
   * derives from the durable active surface on the first request after a resume, and the
   * memory texts come from the committed records, never from the store files. Other
   * failures report and fall back; a malformed present policy refuses the request.
   */
  async requiredUserMessages(sessionId: string): Promise<readonly string[]> {
    try {
      const conversation = await this.#conversation(sessionId);
      if (conversation === undefined) return [];
      const cwd = await this.#cwd(conversation.id);
      const texts: string[] = [];
      if ((await this.#instructionPolicy(conversation)) !== "omit") {
        const instructionsText = await this.#instructions.requiredText(conversation, cwd);
        if (instructionsText !== undefined) texts.push(instructionsText);
      }
      const catalogText = await this.#catalog.requiredText(conversation, cwd);
      if (catalogText !== undefined) texts.push(catalogText);
      texts.push(...(await this.#requiredMemoryTexts(conversation)));
      const snapshotText = await this.#requiredSnapshotText(conversation, cwd);
      if (snapshotText !== undefined) texts.push(snapshotText);
      return texts;
    } catch (error) {
      if (error instanceof InstructionPolicyInvalidError) throw error;
      this.report(error);
      return [];
    }
  }

  /**
   * The last committed snapshot per memory store, plus any draft queued behind this
   * request. The store files are never read here: a compaction rebuild re-injects the
   * text the log committed, so a resumed host cannot inject a differently rendered copy.
   */
  async #requiredMemoryTexts(conversation: Conversation): Promise<readonly string[]> {
    const sessionId = String(conversation.id);
    try {
      let snapshots = this.#requiredMemory.get(sessionId);
      if (snapshots === undefined) {
        const pending = lastMemorySnapshots(
          this.#writer.pendingEntries(sessionId, MEMORY_CONTEXT_STORES.map(memoryContextKey)),
        );
        const visible = lastMemorySnapshots(await this.#writer.visible(conversation));
        // A store with neither a visible nor a pending record may have had its record
        // replaced by a compaction; the active surface is only a window, so the log is
        // the last place the committed text lives. One scan per session is cached below.
        const missing = MEMORY_CONTEXT_STORES.some(
          (store) => !pending.has(store) && !visible.has(store),
        );
        const committed = missing ? await this.#committedMemorySnapshots(conversation) : undefined;
        snapshots = new Map([...(committed ?? []), ...visible, ...pending]);
        this.#requiredMemory.set(sessionId, snapshots);
      }
      return orderedMemoryTexts(snapshots);
    } catch (error) {
      this.report(error);
      return [];
    }
  }

  /**
   * The newest committed snapshot text per store over the whole log, newest first. A
   * compaction replaces a range of active entries but never rewrites the log, so this is
   * the durable copy the guard restores. Scanned once per session; the caller caches it.
   */
  async #committedMemorySnapshots(
    conversation: Conversation,
  ): Promise<Map<MemoryContextStore, string>> {
    const snapshots = new Map<MemoryContextStore, string>();
    let cursor: Cursor | undefined;
    for (;;) {
      const page = await conversation.entries(
        { order: "descending" },
        MEMORY_LOG_PAGE_SIZE,
        cursor,
        this.#options.context,
      );
      for (const entry of page.items) {
        const snapshot = memorySnapshotOf(entry);
        if (snapshot !== undefined && !snapshots.has(snapshot.store)) {
          snapshots.set(snapshot.store, snapshot.text);
        }
      }
      if (page.next === undefined || snapshots.size === MEMORY_CONTEXT_STORES.length) {
        return snapshots;
      }
      cursor = page.next;
    }
  }

  /**
   * Admit one store's rendered snapshot as its prompt record, and keep the same text for
   * the request guard. The record is the prompt's only source: a failed admission is the
   * caller's to report, and the write itself stays durable.
   */
  async admitMemorySnapshot(
    conversation: Conversation,
    store: MemoryContextStore,
    rendered: string,
  ): Promise<void> {
    const text = memoryContextText(rendered);
    await this.admitNotice(
      conversation,
      {
        source: MEMORY_CONTEXT_SOURCE,
        producer: MEMORY_CONTEXT_PRODUCER,
        text,
        form: MEMORY_CONTEXT_FORM,
        data: { store },
      },
      memoryContextKey(store),
    );
    const sessionId = String(conversation.id);
    const next = new Map(this.#requiredMemory.get(sessionId) ?? []);
    next.set(store, text);
    this.#requiredMemory.set(sessionId, next);
  }

  /**
   * Admit one sourced notice. A live run queues it at the next step boundary; an
   * idle session appends it immediately. Returns the admission's submission id, or
   * `undefined` when a boundary placed a queued draft under this write, so the caller
   * can recompose against the new surface.
   */
  async admitNotice(
    conversation: Conversation,
    draft: {
      readonly source: string;
      readonly producer: string;
      readonly text: string;
      readonly form: string;
      /** Extra durable provenance stored beside source/producer/timestamp/form. */
      readonly data?: JsonObject;
      /** Recovery uses a checkpoint-owned request identity, independent of the visible surface. */
      readonly requestId?: string;
      /** Recovery uses the checkpoint's committed instant on every retry. */
      readonly timestamp?: number;
    },
    coalesceKey?: string,
  ): Promise<{ readonly submissionId: string } | undefined> {
    const entries = await this.#writer.visible(conversation);
    const admission = await this.#writer.admit(
      conversation,
      {
        source: draft.source,
        producer: draft.producer,
        text: draft.text,
        timestamp: draft.timestamp ?? Date.now(),
        data: { ...draft.data, form: draft.form },
      },
      {
        ...(coalesceKey === undefined ? {} : { coalesceKey }),
        ...(draft.requestId === undefined ? {} : { requestId: draft.requestId }),
        surface: contextSurfaceOf(entries),
      },
    );
    // The real submission id is the caller's delivery receipt (the request id is not
    // the same thing); `undefined` means a boundary placed an older queued draft and the
    // caller must recompose against the new surface.
    return admission === undefined ? undefined : { submissionId: admission.submissionId };
  }

  async #requiredSnapshotText(
    conversation: Conversation,
    cwd: string,
  ): Promise<string | undefined> {
    const sessionId = String(conversation.id);
    const cached = this.#requiredSnapshots.get(sessionId);
    if (cached !== undefined) return cached ?? undefined;
    // Durable first, like the instructions baseline and the skill catalog: the guard
    // re-injects the text the log committed. Rendering it here instead lets a restarted
    // host re-derive a different text - the Web GUI URL falls back to the configured
    // origin until a page reconnects - so the committed snapshot looks missing and an
    // unlogged extra copy lands in every request of the resumed run (P19).
    const committed = await this.#snapshot.committedText(conversation);
    if (committed !== undefined) {
      this.#requiredSnapshots.set(sessionId, committed);
      return committed;
    }
    await this.#options.prime?.(sessionId);
    const text = await this.#snapshot.requiredText(sessionId, cwd);
    this.#requiredSnapshots.set(sessionId, text ?? null);
    return text;
  }

  /** Read each decision from committed state; never cache a possibly stale omission flag. */
  async #instructionPolicy(conversation: Conversation): Promise<"inherit" | "omit"> {
    return readInstructionPolicy(this.#options.runtime, conversation.id, this.#options.context);
  }

  /** The session fixed cwd, or the process directory the host env falls back to. */
  async #cwd(id: ConversationId): Promise<string> {
    const agent = await this.#options.runtime.snapshot(AgentDoc, id, this.#options.context);
    const cwd = agent?.["cwd"];
    return typeof cwd === "string" && cwd.trim().length > 0 ? cwd : process.cwd();
  }

  /**
   * The window of the model the session currently selects, or undefined when it states none
   * or the catalog does not know it. Read per compose: a model switch reaches the next
   * baseline; the guard's cached text keeps the window it was rendered with until then.
   */
  async #sessionWindow(sessionId: string): Promise<number | undefined> {
    const model = await readSessionModel(this.#options.runtime, this.#options.context, sessionId);
    return model === null ? undefined : this.#options.windowOf(model.provider, model.modelId);
  }

  async #conversation(sessionId: string): Promise<Conversation | undefined> {
    const cached = this.#conversations.get(sessionId);
    if (cached !== undefined) return cached;
    const conversation = await this.#options.runtime.conversation(
      conversationId(sessionId),
      this.#options.context,
    );
    if (conversation !== undefined) this.#conversations.set(sessionId, conversation);
    return conversation;
  }
}
