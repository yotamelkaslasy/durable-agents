import {
  defineDoc,
  defineExtension,
  GenerationTask,
  hook,
  type Conversation,
  type ConversationId,
  type Cursor,
  type Extension,
  type Tx,
} from "@earendil-works/pi-durable";
import { SOURCED_CONTEXT_KIND } from "./admission.js";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { conversationId } from "./lifecycle.js";
import { userMessageText } from "./model-text.js";
import {
  browserTimeZoneContextOf,
  canonicalTimeZone,
  committedStepCount,
  hostProcessTimeZone,
  newestTimeReadingOf,
  newestUserEntryIndex,
  precedingModelVisibleAt,
  renderTimeReading,
  type BrowserTimeZoneContext,
} from "./time-reading.js";

/** Minimum milliseconds between two durable readings; an identical zone inside it is not repeated. */
const DUPLICATE_WINDOW_MS = 10 * 60 * 1_000;
/** The projection keeps at most this many unclaimed submit zones (a queue/steer backlog is B11's). */
const PENDING_LIMIT = 8;
/** The committed-log page size the one-time turn-ordinal initialisation reads. */
const HISTORY_PAGE_SIZE = 100;

/** One submit's recorded client zone, waiting for the human entry it will become. */
type PendingTimeZone = { seq: string; zone: string | null };

/**
 * The durable projection the time-context producer maintains per conversation: the
 * human-turn ordinal it has counted so far, the browser zones the current Turn's human
 * entries claimed, and the client zones of admitted-but-not-yet-claimed submits.
 *
 * It is a host document, not a transcript entry: the reading it produces is the
 * transcript entry (a da.context sourced user message), and this state is the
 * replayable counter/zone memory Pi has no seam for.
 */
export type TimeContextState = {
  /** 1-based ordinal of the newest human (pi.user) entry counted so far; 0 before initialisation. */
  turn: number;
  /** The newest human entry id counted at turn; null before initialisation. */
  userEntryId: string | null;
  /** Distinct canonical browser zones the current Turn's human entries claimed. */
  turnZones: string[];
  /** Admitted submit zones not yet claimed by a Turn, in submit order. */
  pending: PendingTimeZone[];
};

/** Latest-only host state: fork copies the current value, as the request-timing document does. */
const TimeContextDoc = defineDoc<TimeContextState>({
  kind: "da.time-context",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ turn: 0, userEntryId: null, turnZones: [], pending: [] }),
});

/** The subset of a committed entry the derivation reads. */
export interface TimeContextEntry {
  readonly id: string;
  readonly kind: string;
  readonly model?: readonly {
    readonly role: string;
    readonly timestamp?: number;
    readonly content?: unknown;
  }[];
  readonly data?: unknown;
}

/** Why one request attempt gets no new reading. */
export type TimeContextSuppression = "retry" | "interval";

/** The attempt's reading facts and the projection after it. */
export interface DerivedTimeContext {
  /** 1-based human-turn ordinal this request belongs to. */
  readonly turn: number;
  /** 1-based request ordinal inside the Turn: 1 + committed responses since the opening human entry. */
  readonly step: number;
  /** The browser-zone facts the reading states. */
  readonly browser: BrowserTimeZoneContext;
  /** The zone the timestamp is displayed in: the resolved browser zone, else the host process zone. */
  readonly displayTimeZone: string;
  /** The instant the elapsed line measures from; undefined renders unavailable. */
  readonly previousAt: number | undefined;
  /** Present when this attempt must not emit a new reading. */
  readonly suppressed?: TimeContextSuppression;
  /**
   * The durable reading this attempt already has (a retry): its text and instant are
   * reused for the attempt so a recovered request that predates the commit still reads it,
   * and no second entry is written.
   */
  readonly reuse?: { readonly text: string; readonly timestamp: number };
  /** The pending submit zones this derivation claimed (the commit removes them). */
  readonly consumed: readonly PendingTimeZone[];
  /** The projection after this attempt. */
  readonly state: TimeContextState;
}

/**
 * Derive one request attempt's reading facts from the committed active surface and the
 * durable projection, without I/O.
 *
 * - turn: the initialized projection continues by counting human entries newer than the
 *   one it recorded; an uninitialized projection starts from the caller's whole-log count
 *   (the durable local Turn vocabulary).
 * - step: 1 + the committed assistant messages after the newest human entry (a Turn's
 *   steps are its committed responses).
 * - browser: the distinct canonical zones the current Turn's human entries reported.
 * - previousAt: step 1 measures from the latest model-visible message before the Turn
 *   opener; later steps measure from the preceding visible reading of the same Turn.
 * - suppressed: a visible reading for the same turn and step is a retry; a visible reading
 *   inside the window whose zone matches the request's is the duplicate rule. The zone
 *   comparison keeps the landed A-to-B-to-A behaviour (a changed zone re-emits) and the
 *   visibility read keeps the compaction re-arm.
 */
export function deriveTimeContext(input: {
  readonly entries: readonly TimeContextEntry[];
  readonly state: TimeContextState | undefined;
  /** Human-entry count over the whole committed log; read only when the projection is uninitialized. */
  readonly wholeLogUsers: number;
  readonly now: number;
  readonly hostTimeZone?: string;
  readonly windowMs?: number;
}): DerivedTimeContext {
  const { entries, now } = input;
  const windowMs = input.windowMs ?? DUPLICATE_WINDOW_MS;
  const hostTimeZone = input.hostTimeZone ?? hostProcessTimeZone();
  const state = input.state;
  const countedEntryId = state === undefined ? null : state.userEntryId;
  const openerIndex = newestUserEntryIndex(entries);
  const newUsers =
    countedEntryId === null
      ? openerIndex >= 0
        ? [entries[openerIndex]].filter((entry): entry is TimeContextEntry => entry !== undefined)
        : []
      : entries.filter(
          (entry) => entry.kind === "pi.user" && Number(entry.id) > Number(countedEntryId),
        );
  const turn = countedEntryId === null ? input.wholeLogUsers : (state?.turn ?? 0) + newUsers.length;
  const userEntryId = openerIndex >= 0 ? (entries[openerIndex]?.id ?? null) : countedEntryId;
  const pending = state === undefined ? [] : [...state.pending];
  const consumed = pending.splice(0, Math.min(newUsers.length, pending.length));
  const turnZones =
    newUsers.length > 0
      ? consumed.flatMap((entry) => (entry.zone === null ? [] : [entry.zone]))
      : state === undefined
        ? []
        : [...state.turnZones];
  const step = committedStepCount(entries) + 1;
  const browser = browserTimeZoneContextOf(turnZones);
  const displayTimeZone = browser.kind === "resolved" ? browser.timeZone : hostTimeZone;
  const newest = newestTimeReadingOf(entries);
  const previousAt =
    step === 1
      ? precedingModelVisibleAt(entries, openerIndex)
      : newest !== undefined && newest.data.turn === turn
        ? newest.data.timestamp
        : undefined;
  let suppressed: TimeContextSuppression | undefined;
  let reuse: { readonly text: string; readonly timestamp: number } | undefined;
  if (newest !== undefined) {
    if (newest.data.turn === turn && newest.data.step === step) {
      suppressed = "retry";
      const committed = entries[newest.index];
      const text = committed === undefined ? undefined : readingTextOf(committed);
      if (text !== undefined) reuse = { text, timestamp: newest.data.timestamp };
    } else if (
      newest.data.timestamp <= now &&
      now - newest.data.timestamp < windowMs &&
      zoneMatches(newest.data.browserTimeZone, browser)
    ) {
      suppressed = "interval";
    }
  }
  return {
    turn,
    step,
    browser,
    displayTimeZone,
    previousAt,
    ...(suppressed === undefined ? {} : { suppressed }),
    ...(reuse === undefined ? {} : { reuse }),
    consumed,
    state: {
      turn,
      userEntryId,
      turnZones,
      pending,
    },
  };
}

/** The model-visible text of a committed reading entry, or undefined when it carries none. */
function readingTextOf(entry: TimeContextEntry): string | undefined {
  const content = entry.model?.[0]?.content;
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

/** Whether the newest visible reading's recorded zone is the same fact this request reports. */
function zoneMatches(recorded: string | null, browser: BrowserTimeZoneContext): boolean {
  if (browser.kind === "resolved") return recorded === browser.timeZone;
  if (browser.kind === "missing") return recorded === null;
  return false;
}

/** The request-preparation port the Pi generation hook calls. */
export interface TimeContextPort {
  /**
   * Compose and durably commit this attempt's reading. Returns the model-visible text and
   * its instant, or undefined when the attempt must not carry one. Never throws: an
   * optional context must not fail the request it decorates.
   */
  prepare(
    sessionId: string,
  ): Promise<{ readonly text: string; readonly timestamp: number } | undefined>;
}

export interface TimeContextOptions {
  readonly runtime: SessionRuntime;
  /** The host background context: every durable read/write here uses it. */
  readonly context: SessionContext;
  /** Receives failures a host contains; the reading is optional, so its failure never fails a request. */
  readonly onReport?: (error: unknown) => void;
  /** Fixed clock seam; production and tests read the wall clock. */
  readonly now?: () => number;
}

/**
 * The host-session owner of the model-visible clock reading. It records the client zone a
 * submit carried, and at request preparation derives, commits and returns the reference-shaped
 * three-line reading.
 *
 * The reading is committed at the same preparation that injects it, so every
 * model-visible message is also in the durable log (the host's standing order) and the
 * durable order is the served order: after its Turn's human entry, before the answer.
 */
export class TimeContext implements TimeContextPort {
  readonly #options: TimeContextOptions;

  constructor(options: TimeContextOptions) {
    this.#options = options;
  }

  /**
   * Record the client browser zone one submit carried, keyed by its admission request id.
   * Idempotent per key; a malformed or absent zone is recorded as null (unavailable),
   * which still claims its Turn's zone slot instead of borrowing an older submit's zone.
   */
  async recordSubmitZone(sessionId: string, seq: string, clientTimeZone: unknown): Promise<void> {
    const zone = canonicalTimeZone(clientTimeZone) ?? null;
    try {
      await this.#commitState(sessionId, (draft) => {
        const existing = draft.pending.find((candidate) => candidate.seq === seq);
        if (existing !== undefined) {
          existing.zone = zone;
          return;
        }
        draft.pending.push({ seq, zone });
        if (draft.pending.length > PENDING_LIMIT) {
          draft.pending.splice(0, draft.pending.length - PENDING_LIMIT);
        }
      });
    } catch (error) {
      this.#report(error);
    }
  }

  /** Drop a recorded zone whose input settled without ever being placed. */
  async forgetSubmitZone(sessionId: string, seq: string): Promise<void> {
    try {
      await this.#commitState(sessionId, (draft) => {
        draft.pending = draft.pending.filter((candidate) => candidate.seq !== seq);
      });
    } catch (error) {
      this.#report(error);
    }
  }

  async prepare(
    sessionId: string,
  ): Promise<{ readonly text: string; readonly timestamp: number } | undefined> {
    try {
      const conversation = await this.#conversation(sessionId);
      if (conversation === undefined) return undefined;
      const view = await conversation.context(this.#options.context);
      const state = await this.#readState(conversation.id);
      const wholeLogUsers =
        state === undefined || state.userEntryId === null
          ? await countWholeLogUsers(conversation, this.#options.context)
          : 0;
      const now = this.#options.now?.() ?? Date.now();
      const derived = deriveTimeContext({
        entries: view.entries.map((entry) => ({
          id: String(entry.id),
          kind: entry.kind,
          ...(entry.model === undefined ? {} : { model: entry.model }),
          ...(entry.data === undefined ? {} : { data: entry.data }),
        })),
        state,
        wholeLogUsers,
        now,
      });
      if (derived.reuse !== undefined) {
        // A retry (or a recovered attempt whose cutoff predates the commit): reuse the
        // durable reading instead of writing a second one. The extension injects it only
        // when the attempt's messages do not already carry it.
        return derived.reuse;
      }
      if (derived.suppressed !== undefined) {
        // The Turn bookkeeping may have advanced (a new human entry, its claimed zone)
        // even when the reading is suppressed; persist it so the next attempt is exact.
        if (stateChanged(state, derived.state)) await this.#writeState(conversation.id, derived);
        return undefined;
      }
      const text = renderTimeReading({
        now,
        turn: derived.turn,
        step: derived.step,
        browser: derived.browser,
        displayTimeZone: derived.displayTimeZone,
        previousAt: derived.previousAt,
      });
      const elapsedMs =
        derived.previousAt === undefined ? undefined : Math.max(0, now - derived.previousAt);
      const consumed = new Set(derived.consumed.map((entry) => entry.seq));
      const hostTimeZone = hostProcessTimeZone();
      await this.#options.runtime.commit(async (tx) => {
        const draft = await tx.doc(TimeContextDoc, conversation.id);
        draft.turn = derived.turn;
        draft.userEntryId = derived.state.userEntryId;
        draft.turnZones = [...derived.state.turnZones];
        draft.pending = draft.pending.filter((entry) => !consumed.has(entry.seq));
        await tx.appendEntry(conversation.id, {
          kind: SOURCED_CONTEXT_KIND,
          model: [{ role: "user", content: text, timestamp: now }],
          data: {
            source: "time",
            producer: "browser-submit",
            timestamp: now,
            turn: derived.turn,
            step: derived.step,
            browserTimeZone: derived.browser.kind === "resolved" ? derived.browser.timeZone : null,
            hostTimeZone,
            ...(elapsedMs === undefined ? {} : { elapsedMs }),
          },
        });
      }, this.#options.context);
      return { text, timestamp: now };
    } catch (error) {
      this.#report(error);
      return undefined;
    }
  }

  /** Write the advanced projection without a reading (a suppressed attempt's new Turn). */
  async #writeState(conversationId: ConversationId, derived: DerivedTimeContext): Promise<void> {
    const consumed = new Set(derived.consumed.map((entry) => entry.seq));
    await this.#commitState(String(conversationId), (draft) => {
      draft.turn = derived.turn;
      draft.userEntryId = derived.state.userEntryId;
      draft.turnZones = [...derived.state.turnZones];
      draft.pending = draft.pending.filter((entry) => !consumed.has(entry.seq));
    });
  }

  async #commitState(sessionId: string, mutate: (draft: TimeContextState) => void): Promise<void> {
    await this.#options.runtime.commit(async (tx: Tx) => {
      const draft = await tx.doc(TimeContextDoc, conversationId(sessionId));
      mutate(draft);
    }, this.#options.context);
  }

  async #readState(id: ConversationId): Promise<TimeContextState | undefined> {
    const value = await this.#options.runtime.snapshot(TimeContextDoc, id, this.#options.context);
    if (value === undefined) return undefined;
    return stateOf(value);
  }

  async #conversation(sessionId: string): Promise<Conversation | undefined> {
    try {
      return await this.#options.runtime.conversation(
        conversationId(sessionId),
        this.#options.context,
      );
    } catch {
      return undefined;
    }
  }

  #report(error: unknown): void {
    this.#options.onReport?.(error);
  }
}

/** Whether the derivation advanced the projection (a new Turn, a claimed zone, a consumed submit). */
function stateChanged(state: TimeContextState | undefined, next: TimeContextState): boolean {
  if (state === undefined) return true;
  return (
    state.turn !== next.turn ||
    state.userEntryId !== next.userEntryId ||
    state.turnZones.join("|") !== next.turnZones.join("|") ||
    state.pending.length !== next.pending.length
  );
}

/** Read the stored projection tolerantly: a malformed member is treated as absent, never guessed. */
function stateOf(value: unknown): TimeContextState | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const turn = record["turn"];
  const userEntryId = record["userEntryId"];
  const turnZones = record["turnZones"];
  const pending = record["pending"];
  if (typeof turn !== "number" || !Number.isSafeInteger(turn) || turn < 0) return undefined;
  if (userEntryId !== null && typeof userEntryId !== "string") return undefined;
  if (!Array.isArray(turnZones) || !turnZones.every((zone) => typeof zone === "string")) {
    return undefined;
  }
  if (!Array.isArray(pending)) return undefined;
  const zones: PendingTimeZone[] = [];
  for (const candidate of pending) {
    if (typeof candidate !== "object" || candidate === null) continue;
    const item = candidate as Record<string, unknown>;
    const seq = item["seq"];
    const zone = item["zone"];
    if (typeof seq !== "string") continue;
    if (zone !== null && typeof zone !== "string") continue;
    zones.push({ seq, zone });
  }
  return { turn, userEntryId, turnZones: [...turnZones], pending: zones };
}

/** The human-entry count over the whole committed log (one-time projection initialisation). */
async function countWholeLogUsers(
  conversation: Conversation,
  context: SessionContext,
): Promise<number> {
  let count = 0;
  let cursor: Cursor | undefined;
  for (;;) {
    const page = await conversation.entries(
      { order: "ascending" },
      HISTORY_PAGE_SIZE,
      cursor,
      context,
    );
    for (const entry of page.items) {
      if (entry.kind === "pi.user") count += 1;
    }
    if (page.next === undefined) return count;
    cursor = page.next;
  }
}

/**
 * The Pi generation extension: at request preparation it appends the reading to the
 * attempt's messages, upstream's position for the claimed batch. The port owns the durable
 * commit; a hook that returns nothing leaves the request as it was.
 */
export function createTimeContextExtension(port: TimeContextPort): Extension {
  return defineExtension({
    name: "time-context",
    hooks: [
      hook(GenerationTask, {
        async beforeRequest(request, api) {
          const reading = await port.prepare(String(api.conversationId));
          if (reading === undefined) return undefined;
          // A retry reuses the committed reading; it is already in the attempt when the
          // request was prepared at a cutoff that includes it.
          if (request.messages.some((message) => userMessageText(message) === reading.text)) {
            return undefined;
          }
          return {
            messages: [
              ...request.messages,
              {
                role: "user",
                content: [{ type: "text", text: reading.text }],
                timestamp: reading.timestamp,
              },
            ],
          };
        },
      }),
    ],
  });
}
