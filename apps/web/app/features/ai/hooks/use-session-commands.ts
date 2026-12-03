import type { MutableRefObject } from "react";
import { toast } from "sonner";
import type {
  GoalCommandResult,
  PermissionPresetKey,
  PlanReviewDecision,
  SessionQueueAction,
  SessionView,
} from "@durable-agents/contracts";
import {
  COMPACT_COMMAND,
  useComposerParkedStore,
  type ParkedQueueRow,
  type useComposerDraft,
} from "@durable-agents/client-chat";

import { errorMessage } from "../../../lib/error-message.ts";
import type {
  CallSession,
  PendingSend,
  SetPendingSends,
  SetSendError,
} from "./use-session-view.ts";

/** The composer draft the page owns, named through the client-chat hook's own shape. */
export type SessionComposer = ReturnType<typeof useComposerDraft>;

/** The shared state the command hook needs from the route. */
type SessionCommandsOptions = {
  readonly sessionId: string | undefined;
  readonly callSession: CallSession;
  readonly composer: SessionComposer;
  /** The open frame: Stop reads its queue before the abort withdraws it. */
  readonly view: SessionView;
  /** The page's own queued echoes: Stop parks them with the host rows they will never replace. */
  readonly pendingSends: readonly PendingSend[];
  readonly setSendError: SetSendError;
  readonly setPendingSends: SetPendingSends;
  /** Bumped by every Stop: a Resume walk stops where the reader halted it. */
  readonly stopEpoch: MutableRefObject<number>;
};

/** Every write the page sends to the open session, plus the command-menu dispatch it feeds. */
export type SessionCommands = {
  readonly runCompact: () => void;
  readonly runGoal: (input: string) => Promise<GoalCommandResult>;
  readonly reportGoal: (input: string) => void;
  readonly onStop: () => Promise<void>;
  readonly onContinue: () => Promise<void>;
  readonly onUpdateQueue: (itemId: string, action: SessionQueueAction) => Promise<void>;
  readonly onSelectThinking: (level: SessionView["thinkingLevel"]) => Promise<void>;
  readonly onSelectModel: (modelId: string) => Promise<void>;
  readonly onSelectPermissionPreset: (preset: PermissionPresetKey) => Promise<void>;
  readonly onSetPlanMode: (enabled: boolean) => Promise<void>;
  readonly onApprove: (requestId: string) => Promise<void>;
  readonly onDeny: (requestId: string) => Promise<void>;
  readonly onReviewPlan: (
    id: string,
    decision: PlanReviewDecision,
    feedback?: string,
  ) => Promise<void>;
  readonly onDiscussPlan: (id: string, markdown: string, feedback?: string) => Promise<void>;
  readonly onAnswerQuestion: (
    id: string,
    optionIds: readonly string[],
    answer?: string,
  ) => Promise<void>;
};

/**
 * The page's command wrappers: every host write that is not a prompt submit, all sharing
 * the page's error line. The chat panel and the composer chip invoke them; the submit
 * pipeline and the command menu also run the compact, goal and plan commands from here.
 * @param sessionId - the open session; absent refuses every command.
 * @param callSession - the session handle call the wrappers run through.
 * @param composer - the live draft, for the discuss hand-off and the command menu.
 * @param view - the open frame; Stop reads its queue.
 * @param pendingSends - the page's own queued echoes; Stop parks them.
 * @param setSendError - the page's error line.
 * @param setPendingSends - Stop withdraws the page's queued echoes with the host queue.
 * @returns the wrappers and the shared command runners.
 */
export function useSessionCommands({
  sessionId,
  callSession,
  composer,
  view,
  pendingSends,
  setSendError,
  setPendingSends,
  stopEpoch,
}: SessionCommandsOptions): SessionCommands {
  function runCompact() {
    if (sessionId === undefined) return;
    setSendError(null);
    void (async () => {
      const call = await callSession(sessionId, (session, ctx) => session.compact({}, ctx));
      if (call.status === "failed") {
        setSendError(errorMessage(call.cause, `Could not run ${COMPACT_COMMAND.title}`));
      }
    })();
  }

  /**
   * Runs one `/goal` input on the host. The host owns the grammar and the copy; the page
   * only strips the token and shows the result (a refusal on the composer's error line, a
   * state change through the GoalBar, which reads `SessionView.goal`).
   */
  async function runGoal(input: string): Promise<GoalCommandResult> {
    if (sessionId === undefined) {
      return { ok: false, text: "No session is open" };
    }
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.goalCommand({ input }, ctx),
    );
    if (call.status === "failed") {
      return { ok: false, text: errorMessage(call.cause, "Could not run /goal") };
    }
    if (call.status === "skipped") {
      return { ok: false, text: "No session is open" };
    }
    return call.value;
  }

  function reportGoal(input: string): void {
    void (async () => {
      const result = await runGoal(input);
      if (!result.ok) {
        setSendError(result.text);
        return;
      }
      // A show with no goal states that on the composer's toast line; a show with a goal
      // is already drawn by the GoalBar, so it adds no toast. A mutation states itself
      // through the strip's next frame, exactly as `/compact` reports through its row.
      if (input.trim() === "" && result.text.startsWith("No goal")) {
        toast.success(result.text.split("\n")[0] ?? "No goal is currently set.");
      }
    })();
  }

  /**
   * Stop. `Conversation.abort` withdraws every queued input on the host, so the reader's queued
   * prompts would go with it; instead the page captures them first and moves them into the paused
   * dock, where nothing fires until the reader resumes, edits or deletes a row.
   *
   * The capture is synchronous and happens before the first `await`: the re-presented view has no
   * queue, and the view hook's reconciliation drops every echo the moment `running` goes false
   * (`use-session-view.ts`), so rows read after the call would be rows already gone.
   *
   * A failed or skipped abort withdrew nothing, so it is a strict no-op on the reader's rows: the
   * host still holds the queue, the echoes still describe it, and this hook writes neither. Only an
   * `ok` abort may park rows or clear echoes, because a skipped call never reached the host.
   * (Putting captured echoes "back" would be theatre — the view hook's reconciliation keeps an echo
   * only while `view.running`, so a row it dropped inside the abort's own window cannot be restored
   * here.)
   */
  async function onStop() {
    if (sessionId === undefined) return;
    setSendError(null);
    // A Stop is the halt gesture for everything the page is doing, including a Resume walk.
    stopEpoch.current += 1;
    const captured = captureStopRows();
    const call = await callSession(sessionId, (session, ctx) => session.abort({}, ctx));
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not stop"));
      return;
    }
    if (call.status === "skipped") {
      setSendError("The page is not connected to the host");
      return;
    }
    // The host withdrew its queue; the echoes describing those rows go with it, and the words
    // themselves are now the paused list's.
    setPendingSends([]);
    useComposerParkedStore.getState().park(sessionId, captured.parked);
  }

  /**
   * The rows a Stop would lose, read in the order the reader queued them: the host's queue
   * oldest first, then the page's own echoes the host had not carried yet. A row an echo shares
   * with the queue has already been taken over by its host row, so it is only captured once.
   *
   * A row whose text is empty carried attachments alone. The wire's row is the only record of
   * them and it holds a count, not the parts, so there is nothing a resume could send: such a row
   * is not parked, and the Agent Note records that as the residual it is.
   */
  function captureStopRows(): {
    readonly echoes: readonly PendingSend[];
    readonly parked: readonly ParkedQueueRow[];
  } {
    const queued = view.queue ?? [];
    const queuedIds = new Set(queued.map((row) => row.id));
    const echoes = pendingSends.filter((row) => !queuedIds.has(row.id));
    const rows: ParkedQueueRow[] = [
      ...queued.map((row) => ({
        id: row.id,
        text: row.text,
        ...(row.attachments === undefined || row.attachments === 0
          ? {}
          : { attachmentCount: row.attachments }),
      })),
      ...echoes.map((row) => ({
        id: row.id,
        text: row.text,
        ...(row.attachments === undefined || row.attachments.length === 0
          ? {}
          : { attachmentCount: row.attachments.length }),
      })),
    ];
    return { echoes, parked: rows.filter((row) => row.text.trim() !== "") };
  }

  /**
   * `session.continueRun`: the run-end marker's resume after a run that ended unanswered.
   * The host admits the run on the context as it is and answers; the open feed states the
   * run and its end. A refusal (the conversation started a run first) lands on the
   * composer's error line like every other session command.
   */
  async function onContinue() {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) => session.continueRun({}, ctx));
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not continue the run"));
    }
  }

  /**
   * `session.updateQueue`: the dock's one write. A refusal is thrown back so the dock can
   * state upstream's own failure copy on the page's error line; the page does not translate it.
   */
  async function onUpdateQueue(itemId: string, action: SessionQueueAction) {
    if (sessionId === undefined) throw new Error("No session is open");
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.updateQueue({ itemId, action }, ctx),
    );
    if (call.status === "failed") throw call.cause;
    if (call.status === "skipped") throw new Error("The page is not connected to the host");
  }

  async function onSelectThinking(level: SessionView["thinkingLevel"]) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.setThinking({ level }, ctx),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not change reasoning"));
    }
  }

  async function onSelectModel(modelId: string) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) => session.setModel({ modelId }, ctx));
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not change the model"));
    }
  }

  // The permission commands answer with the effective view, and the open feed re-presents
  // the session after the write: nothing is applied locally, the watch frame is the truth.
  async function onSelectPermissionPreset(preset: PermissionPresetKey) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.setPermission({ preset }, ctx),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not change permissions"));
    }
  }

  /**
   * `session.setPlanMode`, the one writer of the host's plan-mode document. Both the
   * composer chip's off click and the `/plan` command call it; a refusal lands on the
   * composer's error line like every other session command, and the next host frame is
   * what moves the chip — the page keeps no plan-mode flag of its own.
   */
  async function onSetPlanMode(enabled: boolean) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.setPlanMode({ enabled }, ctx),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not change plan mode"));
    }
  }

  // The three decision commands hand over the answer only; the waiting tool task owns the
  // follow-up writes (its plan review becomes decided, its call runs or is refused).
  async function onApprove(requestId: string) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.approve({ requestId }, ctx),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not approve the tool call"));
    }
  }

  async function onDeny(requestId: string) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) => session.deny({ requestId }, ctx));
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not deny the tool call"));
    }
  }

  async function onReviewPlan(id: string, decision: PlanReviewDecision, feedback?: string) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.reviewPlan({ id, decision, ...(feedback === undefined ? {} : { feedback }) }, ctx),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not answer the plan review"));
    }
  }

  /**
   * Discuss is the third review decision plus a hand-off: the raw plan returns to the
   * composer, where the reader revises it, and the host resolves the review as discussed.
   * The reader's words travel with the decision, exactly as they do for Deny.
   */
  async function onDiscussPlan(id: string, markdown: string, feedback?: string) {
    composer.setText(markdown);
    await onReviewPlan(id, "discuss", feedback);
  }

  async function onAnswerQuestion(id: string, optionIds: readonly string[], answer?: string) {
    if (sessionId === undefined) return;
    setSendError(null);
    const call = await callSession(sessionId, (session, ctx) =>
      session.answerQuestion(
        { id, optionIds: [...optionIds], ...(answer === undefined ? {} : { answer }) },
        ctx,
      ),
    );
    if (call.status === "failed") {
      setSendError(errorMessage(call.cause, "Could not answer the question"));
    }
  }

  return {
    runCompact,
    runGoal,
    reportGoal,
    onStop,
    onContinue,
    onUpdateQueue,
    onSelectThinking,
    onSelectModel,
    onSelectPermissionPreset,
    onSetPlanMode,
    onApprove,
    onDeny,
    onReviewPlan,
    onDiscussPlan,
    onAnswerQuestion,
  };
}
