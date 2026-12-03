import { defineDoc, type ConversationId } from "@earendil-works/pi-durable";
import type { SessionContext, SessionPublisher, SessionRuntime } from "./definition.js";
import { applyProviderTitle, clipTitle, normalizeTitleText, truncateTitleBytes } from "./title.js";
import type { TitleRoute } from "./title.js";

/**
 * One auxiliary model request that may name a fresh session.
 *
 * The host-session side owns the decision, the ordering and the durable record; the
 * composition root owns the model collection. This port is the whole boundary between
 * them, so this package never imports a provider SDK or a model collection.
 */
export interface TitleGenerator {
  /** One bounded completion. The returned text is the model's own answer. */
  generate(request: TitleGenerationRequest): Promise<string>;
}

/** One message exactly as the title request sends it, and records it. */
export type TitleGenerationMessage = {
  readonly role: "user";
  readonly text: string;
};

/** One title request, exactly as the generator receives it. */
export interface TitleGenerationRequest {
  /** The session model route, captured at the first prompt. */
  readonly provider: string;
  readonly modelId: string;
  readonly systemPrompt: string;
  readonly messages: readonly TitleGenerationMessage[];
  readonly maxTokens: number;
  /** The request's reasoning effort: the model's minimum, never the session's level. */
  readonly reasoning: "minimal";
  /** Aborted by the request's bound or by host close; a generator must honour it. */
  readonly signal: AbortSignal;
}

/** The output budget: a title is at most 120 bytes, so 64 tokens is ample. */
export const TITLE_REQUEST_MAX_TOKENS = 64;
/** The minimum reasoning effort a capable model accepts. */
export const TITLE_REQUEST_REASONING = "minimal";
/** The request's own bound, independent of the run it rides beside. */
export const TITLE_REQUEST_TIMEOUT_MS = 20_000;
/** The prompt window sent: enough of the first message to name its subject. */
export const TITLE_PROMPT_MAX_BYTES = 4_096;
/** The instruction the request sends; recorded beside the messages. */
export const TITLE_SYSTEM_PROMPT =
  "You name chat sessions. Read the user's first message and reply with a short title of " +
  "three to eight words that names its topic. Reply with the title only: one line of " +
  "plain text, no quotes, no markdown and no trailing period.";

/**
 * The stored auxiliary-request record. `status: "none"` is the never-recorded state the
 * document type needs; a commit always writes the pending facts with it, so no reader
 * sees it. A crash between dispatch and result leaves `pending`, which is the honest
 * state: the call was sent and no outcome was observed.
 */
type TitleRequestState = {
  status: "none" | "pending" | "completed" | "failed";
  provider?: string;
  modelId?: string;
  systemPrompt?: string;
  messages?: TitleGenerationMessage[];
  maxTokens?: number;
  reasoning?: string;
  /** Epoch milliseconds the request was recorded, before it was dispatched. */
  startedAt?: number;
  finishedAt?: number;
  /** The completed result's clipped title. */
  text?: string;
  /** The failed result's error text. */
  error?: string;
};

/**
 * One conversation-scoped record of the auxiliary title request. It is committed
 * before dispatch, so the log states the model call even when the process dies while
 * waiting for it. Latest-only and fork-current like the title it serves.
 */
const TitleRequestDoc = defineDoc<TitleRequestState>({
  kind: "da.title-request",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ status: "none" }),
});

/** One recorded request. The never-recorded state reads as absent, not as this shape. */
export interface TitleRequestRecord {
  readonly status: "pending" | "completed" | "failed";
  readonly provider: string;
  readonly modelId: string;
  readonly systemPrompt: string;
  readonly messages: readonly TitleGenerationMessage[];
  readonly maxTokens: number;
  readonly reasoning: string;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly text?: string;
  readonly error?: string;
}

/** The recorded request, or undefined when this session has none. */
export async function readTitleRequest(
  harness: SessionRuntime,
  id: ConversationId,
  context: SessionContext,
): Promise<TitleRequestRecord | undefined> {
  const value = await harness.snapshot(TitleRequestDoc, id, context);
  if (value === undefined) return undefined;
  const status = value.status;
  if (status !== "pending" && status !== "completed" && status !== "failed") return undefined;
  const provider = value.provider;
  const modelId = value.modelId;
  const systemPrompt = value.systemPrompt;
  const maxTokens = value.maxTokens;
  const reasoning = value.reasoning;
  const startedAt = value.startedAt;
  if (
    typeof provider !== "string" ||
    typeof modelId !== "string" ||
    typeof systemPrompt !== "string" ||
    typeof maxTokens !== "number" ||
    typeof reasoning !== "string" ||
    typeof startedAt !== "number"
  ) {
    return undefined;
  }
  const messages = Array.isArray(value.messages)
    ? value.messages.filter(
        (message): message is TitleGenerationMessage =>
          message.role === "user" && typeof message.text === "string",
      )
    : [];
  return {
    status,
    provider,
    modelId,
    systemPrompt,
    messages,
    maxTokens,
    reasoning,
    startedAt,
    ...(typeof value.finishedAt === "number" ? { finishedAt: value.finishedAt } : {}),
    ...(typeof value.text === "string" ? { text: value.text } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
  };
}

/** What the submit path captures once, before the first prompt is admitted. */
export interface ProviderTitleOptions {
  readonly generator: TitleGenerator;
  /** The session's own route at this prompt. */
  readonly route: TitleRoute;
  /** Host lifetime: a closing host stops waiting and writes nothing further. */
  readonly signal: AbortSignal;
}

/** One scheduled provider title, over the session documents it updates. */
export interface ProviderTitleSchedule extends ProviderTitleOptions {
  readonly runtime: SessionRuntime;
  readonly id: ConversationId;
  readonly context: SessionContext;
  readonly publish: SessionPublisher;
  /** The typed first prompt the fallback title was written from. */
  readonly prompt: string;
  /** The committed first user entry the prompt was placed as. */
  readonly entryId: string;
  /** Test seam: the request's own bound. Defaults to `TITLE_REQUEST_TIMEOUT_MS`. */
  readonly timeoutMs?: number;
}

/** One line of the first prompt, bounded for the request rather than for display. */
export function titleRequestPrompt(text: string): string {
  return truncateTitleBytes(normalizeTitleText(text), TITLE_PROMPT_MAX_BYTES);
}

/** A message for a failure that is not an `Error`. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A promise that rejects with the signal's own reason once it aborts. */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    const fail = () => {
      reject(
        signal.reason instanceof Error ? signal.reason : new Error("the title request was aborted"),
      );
    };
    if (signal.aborted) {
      fail();
      return;
    }
    signal.addEventListener("abort", fail, { once: true });
  });
}

/**
 * Commits the request before it is dispatched. The callback body gates on the stored
 * status, so two concurrent first submits cannot both dispatch: the one whose commit
 * lands second sees `pending` and returns false.
 */
async function recordRequestStart(
  schedule: ProviderTitleSchedule,
  startedAt: number,
): Promise<boolean> {
  const { runtime, id, context, route } = schedule;
  return runtime.commit(async (tx) => {
    const draft = await tx.doc(TitleRequestDoc, id);
    if (draft.status !== "none") return false;
    draft.status = "pending";
    draft.provider = route.provider;
    draft.modelId = route.modelId;
    draft.systemPrompt = TITLE_SYSTEM_PROMPT;
    draft.messages = [{ role: "user", text: titleRequestPrompt(schedule.prompt) }];
    draft.maxTokens = TITLE_REQUEST_MAX_TOKENS;
    draft.reasoning = TITLE_REQUEST_REASONING;
    draft.startedAt = startedAt;
    return true;
  }, context);
}

/** Records the call's outcome over the pending record it opened. */
async function recordRequestOutcome(
  schedule: ProviderTitleSchedule,
  outcome:
    | { readonly status: "completed"; readonly text: string }
    | { readonly status: "failed"; readonly error: string },
): Promise<void> {
  const { runtime, id, context } = schedule;
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(TitleRequestDoc, id);
    if (draft.status !== "pending") return;
    draft.status = outcome.status;
    draft.finishedAt = Date.now();
    if (outcome.status === "completed") draft.text = outcome.text;
    else draft.error = outcome.error;
  }, context);
}

/**
 * Runs one provider title off the submit path.
 *
 * Never rejects and never throws into the submission: a refused, failed, timed-out,
 * aborted or unusable result leaves the deterministic fallback title and records the
 * outcome. The request is recorded before dispatch; the accepted title is written
 * only while the document is still the fallback from this same prompt, and only then
 * is the page re-presented. One request per fresh session: a second run sees the
 * stored record and does nothing.
 */
export async function generateProviderTitle(schedule: ProviderTitleSchedule): Promise<void> {
  const expectedFallback = clipTitle(schedule.prompt);
  if (expectedFallback.length === 0 || schedule.signal.aborted) return;
  const messages: TitleGenerationMessage[] = [
    { role: "user", text: titleRequestPrompt(schedule.prompt) },
  ];
  let recorded: boolean;
  try {
    recorded = await recordRequestStart(schedule, Date.now());
  } catch {
    // The log could not state the request, so it is not dispatched: an unlogged
    // auxiliary model call would break the model-visible ⟺ logged rule.
    return;
  }
  if (!recorded) return;
  const controller = new AbortController();
  const timeoutMs = schedule.timeoutMs ?? TITLE_REQUEST_TIMEOUT_MS;
  const abortLifetime = () => controller.abort(schedule.signal.reason);
  schedule.signal.addEventListener("abort", abortLifetime, { once: true });
  const timer = setTimeout(
    () => controller.abort(new Error(`the title request timed out after ${timeoutMs} ms`)),
    timeoutMs,
  );
  timer.unref();
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    const generated = schedule.generator.generate({
      provider: schedule.route.provider,
      modelId: schedule.route.modelId,
      systemPrompt: TITLE_SYSTEM_PROMPT,
      messages,
      maxTokens: TITLE_REQUEST_MAX_TOKENS,
      reasoning: TITLE_REQUEST_REASONING,
      signal: controller.signal,
    });
    // Raced, not merely awaited: a generator that ignores its signal cannot hold this
    // path past the bound. The losing promise still has a handler, so a late rejection
    // is never unhandled.
    const text = await Promise.race([generated, aborted(controller.signal)]);
    const title = clipTitle(text);
    if (title.length === 0) {
      await recordRequestOutcome(schedule, {
        status: "failed",
        error: "the model returned no usable title",
      }).catch(() => {});
      return;
    }
    await recordRequestOutcome(schedule, { status: "completed", text: title }).catch(() => {});
    const applied = await applyProviderTitle(
      schedule.runtime,
      schedule.id,
      { expectedFallback, title, entryId: schedule.entryId, route: schedule.route },
      schedule.context,
    ).catch(() => false);
    if (applied) {
      await schedule.publish.rememberTitle(schedule.id).catch(() => {});
      schedule.publish.refreshSession(schedule.id);
      schedule.publish.refreshSessions();
    }
  } catch (error) {
    // An aborted host or a failed call: the fallback title stands and the record says
    // what happened. A closing runtime may refuse this write; the pending record then
    // remains, which is the crash case, not an invented success.
    await recordRequestOutcome(schedule, { status: "failed", error: messageOf(error) }).catch(
      () => {},
    );
  } finally {
    clearTimeout(timer);
    schedule.signal.removeEventListener("abort", abortLifetime);
  }
}
