import { createHash } from "node:crypto";
import type { Conversation, EntryRecord, JsonObject, Submission } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/**
 * The durable entry kind every sourced runtime-context message is stored as. One kind,
 * three producers (instructions, runtime snapshot, time); the typed source lives in the
 * entry's `data`, never in a new entry kind (PLAN L6).
 */
export const SOURCED_CONTEXT_KIND = "da.context";

/** One model-visible runtime-context message the host admits into a conversation. */
export interface SourcedContextDraft {
  /** Typed source discriminator stored in the entry data (`time`, `agent-instructions`, ...). */
  readonly source: string;
  /** Producer inside that source (upstream parity: `browser-submit`, `workspace`, `host`). */
  readonly producer: string;
  /** The complete model-visible user message text. */
  readonly text: string;
  /** The host's sampled instant, stored in the entry data and the message. */
  readonly timestamp: number;
  /** Additional typed provenance stored beside source/producer/timestamp. */
  readonly data?: JsonObject;
}

/**
 * The active surface a draft is admitted against. The ids are durable entry ids: an
 * admission's request id is derived from them so a retry of the same logical write in
 * the same visible state is idempotent, while a re-arm after a compaction (a different
 * surface) is a new submission.
 */
export interface ContextSurface {
  readonly head: number | undefined;
  readonly tail: number | undefined;
}

/** The surface of a committed active entry list, oldest first. */
export function contextSurfaceOf(entries: readonly EntryRecord[]): ContextSurface {
  return { head: entries[0]?.id, tail: entries[entries.length - 1]?.id };
}

/**
 * Deterministic request id for one sourced-context write: source + form + content hash +
 * the visible surface it was composed against. A duplicate admission of the same bytes in
 * the same surface returns the existing submission (Pi idempotency, L1); a materialized
 * re-arm after the surface moved (compaction, resume) is a fresh write.
 */
function contextAdmissionRequestId(draft: SourcedContextDraft, surface: ContextSurface): string {
  const form = draft.data?.["form"];
  const digest = createHash("sha1").update(draft.text).digest("hex").slice(0, 16);
  return `da.context:${draft.source}:${typeof form === "string" ? form : ""}:${digest}:${surface.head ?? 0}-${surface.tail ?? 0}`;
}

/** One admitted write's settlement handle. The promise never rejects. */
export interface ContextAdmission {
  readonly submissionId: string;
  readonly settled: Promise<void>;
}

/** A synthetic entry for an admitted-but-not-yet-visible write, appended to a visibility scan. */
export interface PendingContextEntry {
  readonly kind: typeof SOURCED_CONTEXT_KIND;
  readonly model?: readonly {
    readonly role: "user";
    readonly content: string;
    readonly timestamp: number;
  }[];
  readonly data: JsonObject;
}

/** The queued message one coalescing key currently holds. */
export interface PendingContextDraft {
  readonly key: string;
  readonly draft: SourcedContextDraft;
}

interface PendingWrite {
  readonly key: string;
  readonly draft: SourcedContextDraft;
  readonly submission: Submission;
  readonly admission: ContextAdmission;
}

export interface SourcedContextWriterOptions {
  readonly runtime: SessionRuntime;
  readonly context: SessionContext;
  /** Receives failures a host contains; an admission failure on a submit path still throws. */
  readonly onReport?: (error: unknown) => void;
}

export interface AdmitContextOptions {
  /**
   * One pending write per key: an identical queued draft is not admitted twice, and a
   * changed draft withdraws the queued submission before admitting the replacement.
   * Omitted: every call admits.
   */
  readonly coalesceKey?: string;
  /** The committed visible surface the draft was composed against (request-id input). */
  readonly surface: ContextSurface;
  /** A durable, caller-owned identity instead of the ordinary visible-surface hash. */
  readonly requestId?: string;
}

/**
 * The one owner of sourced-context write submission. Every model-visible runtime context
 * the host injects is admitted through Pi's write submission (never a direct commit): idle
 * it appends and settles immediately without a run; while a run is live it queues and is
 * placed at the next step boundary before the next request. Queued writes are NOT visible
 * to `conversation.context()`, so this writer also tracks the pending draft per coalescing
 * key: visibility scans append those synthetic entries, and a second compose either sees
 * them (no duplicate) or withdraws the queued submission before admitting the replacement.
 */
export class SourcedContextWriter {
  readonly #options: SourcedContextWriterOptions;
  readonly #pending = new Map<string, Map<string, PendingWrite>>();

  constructor(options: SourcedContextWriterOptions) {
    this.#options = options;
  }

  /** The committed active entries of one conversation, oldest first. */
  async visible(conversation: Conversation): Promise<readonly EntryRecord[]> {
    const view = await conversation.context(this.#options.context);
    return view.entries;
  }

  /** The pending draft for one coalescing key, when it is still queued. */
  pendingDraft(conversationId: string, key: string): PendingContextDraft | undefined {
    const write = this.#pending.get(conversationId)?.get(key);
    return write === undefined ? undefined : { key: write.key, draft: write.draft };
  }

  /**
   * The synthetic entries of pending drafts, in admission order, for a visibility scan.
   * Pass keys to narrow the scan (one producer's dedupe only needs its own drafts).
   */
  pendingEntries(conversationId: string, keys?: readonly string[]): readonly PendingContextEntry[] {
    const writes = this.#pending.get(conversationId);
    if (writes === undefined) return [];
    const entries: PendingContextEntry[] = [];
    for (const write of writes.values()) {
      if (keys !== undefined && !keys.includes(write.key)) continue;
      entries.push({
        kind: SOURCED_CONTEXT_KIND,
        model: [{ role: "user", content: write.draft.text, timestamp: write.draft.timestamp }],
        data: entryDataOf(write.draft),
      });
    }
    return entries;
  }

  /**
   * Admit one sourced-context write. An identical pending draft is coalesced; a changed
   * one withdraws the queued submission first (one pending write per key).
   *
   * Returns `undefined` when the withdrawal lost a race with a boundary that placed the
   * queued write: the old draft is now visible and no longer withdrawable, so a draft the
   * caller merged from it is stale (admitting it would repeat the block that just landed).
   * The caller must recompose against the now-visible surface and admit only genuinely new
   * transitions (F4).
   *
   * A submit failure is reported and rethrown: a submit path must not continue without its
   * context.
   */
  async admit(
    conversation: Conversation,
    draft: SourcedContextDraft,
    options: AdmitContextOptions,
  ): Promise<ContextAdmission | undefined> {
    const conversationId = String(conversation.id);
    const key = options.coalesceKey;
    if (key !== undefined) {
      const existing = this.#pending.get(conversationId)?.get(key);
      if (existing !== undefined) {
        if (existing.draft.text === draft.text) return existing.admission;
        const withdrawal = await this.#withdraw(conversationId, existing);
        if (withdrawal === "settled") return undefined;
      }
    }
    let submission: Submission;
    try {
      submission = await conversation.submit(
        {
          type: "write",
          requestId: options.requestId ?? contextAdmissionRequestId(draft, options.surface),
          entry: {
            kind: SOURCED_CONTEXT_KIND,
            model: [{ role: "user", content: draft.text, timestamp: draft.timestamp }],
            data: entryDataOf(draft),
          },
        },
        this.#options.context,
      );
    } catch (error) {
      this.#report(error);
      throw error;
    }
    const admission: ContextAdmission = {
      submissionId: String(submission.id),
      settled: this.#observeSettlement(conversationId, submission),
    };
    if (key !== undefined) {
      const writes = this.#pending.get(conversationId) ?? new Map<string, PendingWrite>();
      writes.set(key, { key, draft, submission, admission });
      this.#pending.set(conversationId, writes);
    }
    return admission;
  }

  /**
   * Tolerant settlement: a queued write settles `done` when a boundary places it, or
   * `unanswered` when the surface moved (stale) under it. Either way the pending entry is
   * dropped; a stale write was never placed, so the next compose re-emits it. A rejected
   * wait means the harness closed under the write; the host is shutting down, so the
   * settlement is dropped without a report.
   */
  #observeSettlement(conversationId: string, submission: Submission): Promise<void> {
    return submission.wait(this.#options.context).then(
      () => this.#drop(conversationId, submission),
      () => this.#drop(conversationId, submission),
    );
  }

  /**
   * Withdraw one queued write and report whether it could still be withdrawn.
   * `settled` means a boundary placed it (or its settlement was already recorded): the
   * write is visible now and the caller's pre-merged draft is stale. An abort error
   * (a closing harness) is not observed as a withdrawal either; the pending write stays
   * tracked and the caller is asked to recompose, so no duplicate is admitted.
   */
  async #withdraw(conversationId: string, write: PendingWrite): Promise<"withdrawn" | "settled"> {
    try {
      const outcome = await write.submission.abort(this.#options.context);
      this.#drop(conversationId, write.submission);
      return outcome === "aborted" ? "withdrawn" : "settled";
    } catch (error) {
      this.#report(error);
      return "settled";
    }
  }

  #drop(conversationId: string, submission: Submission): void {
    const writes = this.#pending.get(conversationId);
    if (writes === undefined) return;
    const submissionId = String(submission.id);
    for (const [key, write] of writes) {
      if (String(write.submission.id) === submissionId) writes.delete(key);
    }
    if (writes.size === 0) this.#pending.delete(conversationId);
  }

  #report(error: unknown): void {
    this.#options.onReport?.(error);
  }
}

function entryDataOf(draft: SourcedContextDraft): JsonObject {
  return {
    source: draft.source,
    producer: draft.producer,
    timestamp: draft.timestamp,
    ...(draft.data ?? {}),
  };
}

/** One visible entry's model-facing text (the first message's text blocks joined). */
export interface ContextTextEntry {
  readonly kind: string;
  readonly data?: unknown;
  readonly model?: readonly { readonly content: unknown }[];
}

/** The model-visible text of one entry, or undefined when it carries no text message. */
export function contextEntryText(entry: ContextTextEntry): string | undefined {
  const message = entry.model?.[0];
  if (message === undefined) return undefined;
  const content = message.content;
  if (typeof content === "string") return content.length === 0 ? undefined : content;
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      const candidate = block as { readonly type?: unknown; readonly text?: unknown };
      return candidate.type === "text" && typeof candidate.text === "string"
        ? [candidate.text]
        : [];
    })
    .join("");
  return text.length === 0 ? undefined : text;
}
