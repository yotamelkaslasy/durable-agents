/**
 * The session-reference resolver: @session mentions become one bounded, untrusted
 * snapshot of each cited session, committed as sourced context and injected at request
 * preparation. Ported from upstream's `SessionReferenceResolver`
 * (`packages/context/session-reference/src/index.ts`), with the
 * local `da.context` commit and `GenerationTask.beforeRequest` seam replacing upstream's
 * `agent/pre-step` decision.
 *
 * Placement mirrors the time reading (B6b): the snapshot is committed at the same
 * request preparation that injects it, so every model-visible message is in the durable
 * log and the durable order is the served order. Installed before the time-context
 * extension, the message order is: claimed user message, referenced-sessions snapshot,
 * clock reading.
 */

import type {
  SessionReferenceCandidate,
  SessionReferenceSettings,
  SessionSummary,
} from "@durable-agents/contracts";
import {
  defineExtension,
  GenerationTask,
  hook,
  type Conversation,
  type ConversationId,
  type EntryRecord,
  type Extension,
} from "@earendil-works/pi-durable";

import { SOURCED_CONTEXT_KIND } from "../admission.js";
import type {
  SessionContext,
  SessionIdentity,
  SessionModelCatalog,
  SessionRuntime,
} from "../definition.js";
import { conversationId, readSessionModel } from "../lifecycle.js";
import { userMessageText } from "../model-text.js";
import { rankSessionReferenceCandidates } from "./candidates.js";
import { referenceBudget } from "./config.js";
import { normalizeReferences, parseSessionMentions } from "./mention.js";
import {
  renderReferencePrompt,
  type ReferenceFullSnapshot,
  type ReferenceOmission,
} from "./prompt.js";
import {
  retainReferencedSession,
  type ReferenceRetentionStats,
  type ReferencedSessionData,
} from "./projection.js";
import { renderReferenceTranscript, type ReferenceSpill } from "./spill.js";

/** The `data.source` every session-reference snapshot entry carries. */
export const SESSION_REFERENCE_SOURCE = "session-reference";
/** The `data.producer` the local host records. */
export const SESSION_REFERENCE_PRODUCER = "host";

/** One prepared snapshot: the model-visible text and its committed instant. */
export interface SessionReferenceSnapshot {
  readonly text: string;
  readonly timestamp: number;
}

/** The request-preparation port the Pi generation hook calls. */
export interface SessionReferencePort {
  /**
   * Prepare (or reuse) the snapshot for the newest claimed user message. Never throws:
   * a reference snapshot is optional context and must not fail the request.
   */
  prepare(internalSessionId: string): Promise<SessionReferenceSnapshot | undefined>;
}

export interface SessionReferenceResolverOptions {
  readonly runtime: SessionRuntime;
  /** The host background context: every durable read/write here uses it. */
  readonly context: SessionContext;
  /** The host's model catalog, for the target model's context window. */
  readonly catalog: SessionModelCatalog;
  /**
   * The store's durable identity. It answers both directions this resolver needs: the
   * requesting session's public id (internal → public) and every known session's header
   * (public → internal, the mentioned id the wire carries).
   */
  readonly identity: SessionIdentity;
  /** The host's session list projection (archived sessions included). */
  readonly listSessions: () => Promise<readonly SessionSummary[]>;
  /** Receives failures a host contains; the snapshot is optional, so its failure never fails a request. */
  readonly onReport?: (error: unknown) => void;
  /**
   * The validated `settings.sessionReferences` snapshot, read once at host open.
   * Its bounds decide the mention cap, the candidate limit and the budget fraction.
   */
  readonly references: SessionReferenceSettings;
  /**
   * The host's artifact store, narrowed to one text save. Given, a truncated preview
   * spills its full projected transcript and the omission notice names the artifact;
   * omitted, the notice states `storage-not-configured`. The composition root supplies
   * it over the same store `read_tool_output` reads.
   */
  readonly spill?: ReferenceSpill | undefined;
  /** Fixed clock seam; production and tests read the wall clock. */
  readonly now?: () => number;
}

interface PreparedReference {
  readonly data: ReferencedSessionData;
  /** The whole projected snapshot, before the preview's retention: what a spill saves. */
  readonly fullData: ReferencedSessionData;
  readonly stats: ReferenceRetentionStats;
}

/**
 * The one session-reference service per host process. It owns candidate discovery and
 * the prepare/commit/reuse path; the conversation handles are cached the way the
 * runtime-context owner caches them.
 */
export class SessionReferenceResolver implements SessionReferencePort {
  readonly #options: SessionReferenceResolverOptions;
  readonly #conversations = new Map<string, Conversation>();

  constructor(options: SessionReferenceResolverOptions) {
    this.#options = options;
  }

  /**
   * The other sessions the composer may cite, ranked by working-directory affinity.
   * Reads the host's summary projection only: no other session's log is opened.
   */
  async listCandidates(
    targetSessionId: string,
    query: string,
    signal?: AbortSignal,
  ): Promise<readonly SessionReferenceCandidate[]> {
    signal?.throwIfAborted();
    const sessions = await this.#options.listSessions();
    signal?.throwIfAborted();
    const target = sessions.find((session) => session.id === targetSessionId);
    const targetCwd = target?.workspace?.path;
    return rankSessionReferenceCandidates({
      sessions,
      targetSessionId,
      ...(targetCwd === undefined ? {} : { targetCwd }),
      query,
      limit: this.#options.references.candidateLimit,
    });
  }

  async prepare(internalSessionId: string): Promise<SessionReferenceSnapshot | undefined> {
    try {
      const conversation = await this.#open(internalSessionId);
      if (conversation === undefined) return undefined;
      const targetSessionId = this.#options.identity.sessionIdFor(conversation.id);
      if (targetSessionId === undefined) return undefined;
      const view = await conversation.context(this.#options.context);
      const claimIndex = newestUserEntryIndex(view.entries);
      if (claimIndex < 0) return undefined;
      const claim = view.entries[claimIndex];
      if (claim === undefined) return undefined;
      const claimMessage = claim.model?.[0];
      const claimText = claimMessage === undefined ? undefined : userMessageText(claimMessage);
      if (claimText === undefined) return undefined;
      const references = normalizeReferences(
        targetSessionId,
        parseSessionMentions(claimText),
        this.#options.references.maxReferences,
      );
      if (references.length === 0) return undefined;
      const citeEntryId = String(claim.id);
      // Idempotency/retry: a committed snapshot after the cited entry for the same
      // citation is reused byte for byte, so a recovered request never commits twice
      // and a later source change never rewrites what the model already saw.
      const committed = findCommittedSnapshot(
        view.entries,
        claimIndex,
        citeEntryId,
        references.map((reference) => reference.sessionId),
      );
      if (committed !== undefined) return committed;

      const summaries = await this.#options.listSessions();
      const byId = new Map(summaries.map((session) => [session.id, session]));
      const budget = await this.#targetBudget(conversation.id);
      const prepared: PreparedReference[] = [];
      for (const reference of references) {
        const internalId = this.#internalIdFor(reference.sessionId);
        if (internalId === undefined) continue;
        const source = await this.#open(internalId);
        if (source === undefined) continue;
        const surface = await source.context(this.#options.context);
        const summary = byId.get(reference.sessionId);
        const newest = surface.entries.at(-1);
        const retained = retainReferencedSession(
          {
            sessionId: reference.sessionId,
            label: summary?.title ?? reference.sessionId,
            cwd: summary?.workspace?.path ?? null,
            capturedThroughEntryId: newest === undefined ? null : String(newest.id),
            entries: surface.entries,
          },
          budget,
        );
        if (retained === undefined) {
          // Over-budget fixed JSON leaves no partial snapshot and no commit: a truncated
          // envelope without its source facts would be a lie, not a smaller answer.
          this.#report(
            new Error(
              `session-reference: session "${reference.sessionId}" cannot fit the ${budget}-byte budget`,
            ),
          );
          return undefined;
        }
        prepared.push(retained);
      }
      // A mention naming no session the store knows stays ordinary text: no snapshot.
      if (prepared.length === 0) return undefined;

      const omissions: ReferenceOmission[] = [];
      for (const reference of prepared) {
        if (!reference.stats.truncated) continue;
        omissions.push({
          sessionId: reference.data.sessionId,
          capturedThroughEntryId: reference.data.capturedThroughEntryId,
          omittedMessages: reference.stats.omittedMessages,
          omittedBytes: reference.stats.omittedBytes,
          // The artifact is saved under the asking session's namespace: `read_tool_output`
          // resolves the id with the caller's conversation id, never a public session id.
          fullSnapshot: await this.#spillFullSnapshot(reference, String(conversation.id)),
        });
      }
      const text = renderReferencePrompt(
        prepared.map((reference) => reference.data),
        omissions,
      );
      const now = this.#options.now?.() ?? Date.now();
      const key = `${citeEntryId}|${prepared.map((reference) => reference.data.sessionId).join(",")}`;
      await this.#options.runtime.commit(async (tx) => {
        await tx.appendEntry(conversation.id, {
          kind: SOURCED_CONTEXT_KIND,
          model: [{ role: "user", content: text, timestamp: now }],
          data: {
            source: SESSION_REFERENCE_SOURCE,
            producer: SESSION_REFERENCE_PRODUCER,
            timestamp: now,
            citeEntryId,
            key,
            budget,
            references: prepared.map((reference) => ({
              sessionId: reference.data.sessionId,
              label: reference.data.label,
              capturedThroughEntryId: reference.data.capturedThroughEntryId,
              stats: { ...reference.stats },
            })),
          },
        });
      }, this.#options.context);
      return { text, timestamp: now };
    } catch (error) {
      // Optional context: report and leave the request exactly as it was.
      this.#report(error);
      return undefined;
    }
  }

  /**
   * The internal conversation id for one public session id, from the store's durable
   * identity map. The identity port is this package's own boundary for id translation,
   * so the resolver never reaches the storage backend directly.
   */
  #internalIdFor(publicId: string): string | undefined {
    const fact = this.#options.identity
      .facts()
      .find((candidate) => candidate.sessionId === publicId);
    return fact?.conversationId;
  }

  /** The target session's per-source budget, from its stored model's context window. */
  async #targetBudget(id: ConversationId): Promise<number> {
    try {
      const model = await readSessionModel(
        this.#options.runtime,
        this.#options.context,
        String(id),
      );
      if (model === null) {
        return referenceBudget(undefined, this.#options.references.referenceContextFraction);
      }
      const facts = this.#options.catalog.model(model.provider, model.modelId);
      return referenceBudget(
        facts?.contextWindow,
        this.#options.references.referenceContextFraction,
      );
    } catch {
      // A model read that fails must not fail the optional context; upstream uses the floor.
      return referenceBudget(undefined, this.#options.references.referenceContextFraction);
    }
  }

  async #open(internalSessionId: string): Promise<Conversation | undefined> {
    const cached = this.#conversations.get(internalSessionId);
    if (cached !== undefined) return cached;
    const conversation = await this.#options.runtime.conversation(
      conversationId(internalSessionId),
      this.#options.context,
    );
    if (conversation !== undefined) {
      this.#conversations.set(internalSessionId, conversation);
    }
    return conversation;
  }

  /**
   * Save one truncated preview's whole projected transcript through the host's spill
   * port. A missing port and a rejected save are different outcomes: the missing port
   * says the host has no artifact store, while a rejection means the store exists and
   * failed. Neither fails the request, and neither claims a snapshot it did not save.
   */
  async #spillFullSnapshot(
    reference: PreparedReference,
    sessionId: string,
  ): Promise<ReferenceFullSnapshot> {
    const spill = this.#options.spill;
    if (spill === undefined) return { status: "unavailable", reason: "storage-not-configured" };
    try {
      const saved = await spill.saveText({
        sessionId,
        content: renderReferenceTranscript(reference.fullData),
      });
      return {
        status: "saved",
        artifactId: saved.artifactId,
        bytes: saved.bytes,
        retrieval: `read_tool_output {"artifactId":"${saved.artifactId}"}`,
      };
    } catch (error) {
      this.#report(error);
      return { status: "unavailable", reason: "save-failed" };
    }
  }

  #report(error: unknown): void {
    this.#options.onReport?.(error);
  }
}

/** The newest `pi.user` entry index on the active surface, or -1. */
function newestUserEntryIndex(entries: readonly EntryRecord[]): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    if (entries[index]?.kind === "pi.user") return index;
  }
  return -1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The committed snapshot for one citation, when this attempt is a retry. Matching is by
 * the cited entry and the normalized reference ids (not by the captured-through cut, so
 * a source that changed after capture cannot invalidate the immutable snapshot).
 */
function findCommittedSnapshot(
  entries: readonly EntryRecord[],
  citeIndex: number,
  citeEntryId: string,
  referenceIds: readonly string[],
): SessionReferenceSnapshot | undefined {
  for (let index = citeIndex + 1; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined || entry.kind !== SOURCED_CONTEXT_KIND) continue;
    const data = isRecord(entry.data) ? entry.data : undefined;
    if (data === undefined || data["source"] !== SESSION_REFERENCE_SOURCE) continue;
    if (data["citeEntryId"] !== citeEntryId) continue;
    const references = data["references"];
    if (!Array.isArray(references)) continue;
    const committedIds = references.map((reference) =>
      isRecord(reference) && typeof reference["sessionId"] === "string"
        ? reference["sessionId"]
        : undefined,
    );
    if (
      committedIds.length !== referenceIds.length ||
      committedIds.some((id, position) => id !== referenceIds[position])
    ) {
      continue;
    }
    const message = entry.model?.[0];
    const text = message === undefined ? undefined : userMessageText(message);
    if (text === undefined) continue;
    const timestamp = data["timestamp"];
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) continue;
    return { text, timestamp };
  }
  return undefined;
}

/**
 * The Pi generation extension: at request preparation it appends the snapshot to the
 * attempt's messages, after the claimed user message. The port owns the durable commit;
 * a retry whose attempt already carries the committed text appends nothing.
 */
export function createSessionReferenceExtension(port: SessionReferencePort): Extension {
  return defineExtension({
    name: "session-references",
    hooks: [
      hook(GenerationTask, {
        async beforeRequest(request, api) {
          const prepared = await port.prepare(String(api.conversationId));
          if (prepared === undefined) return undefined;
          if (request.messages.some((message) => userMessageText(message) === prepared.text)) {
            return undefined;
          }
          return {
            messages: [
              ...request.messages,
              {
                role: "user",
                content: [{ type: "text", text: prepared.text }],
                timestamp: prepared.timestamp,
              },
            ],
          };
        },
      }),
    ],
  });
}
