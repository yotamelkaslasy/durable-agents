import { useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import {
  ChatPanel,
  ChatSkillPreview,
  useChatAttachmentBehavior,
  useComposerDraft,
  useWorkDetailsPreferences,
} from "@durable-agents/client-chat";

import { useClient } from "../../../client.tsx";
import { errorMessage } from "../../../lib/error-message.ts";
import { useComposerOutbox } from "../../../features/ai/hooks/use-composer-outbox.ts";
import { useSessionChromePublish } from "../../../features/ai/hooks/use-session-chrome-publish.ts";
import { useSessionReferences } from "../../../features/ai/hooks/use-session-references.ts";
import { useSessionCommands } from "../../../features/ai/hooks/use-session-commands.ts";
import { useSessionSubmit } from "../../../features/ai/hooks/use-session-submit.ts";
import { useSessionWorktree } from "../../../features/ai/hooks/use-session-worktree.ts";
import { useSessionRecoveredInputs } from "../../../features/ai/hooks/use-session-recovered-inputs.ts";
import { ChatWorktreeOption } from "../../../features/ai/ui/chat-worktree-option.tsx";
import { EMPTY_SESSION_VIEW, useSessionView } from "../../../features/ai/hooks/use-session-view.ts";
import { useSessionChrome } from "../../../features/ai/ui/session-chrome.tsx";
import { useSkillCatalog, useSkillPreview } from "../../../features/ai/use-skill-catalog.ts";
import styles from "./$sessionId.module.css";

export function ChatSessionPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const {
    link,
    sessions,
    listed,
    error: clientError,
    loadModels,
    callSession,
    forkSession,
    generation,
    runtimeReady,
  } = useClient();
  // The page's error line: every command wrapper and the submit pipeline write here.
  const [sendError, setSendError] = useState<string | null>(null);
  // Every Stop bumps this, so a Resume walk stops where the reader halted it: the row in flight
  // answers only when its run settles, and the walk would otherwise start a fresh run afterwards.
  const stopEpoch = useRef(0);
  // The open frame, the queued echoes and the earlier-page machinery all belong to the
  // session and are owned by the view hook; the route only composes them.
  const {
    view,
    viewStale,
    pendingSends,
    setPendingSends,
    transcriptSubmit,
    setTranscriptSubmit,
    loadingEarlier,
    onLoadEarlier,
  } = useSessionView({ sessionId, link, generation, runtimeReady, callSession, setSendError });
  const recovered = useSessionRecoveredInputs({
    sessionId,
    generation,
    runtimeReady: runtimeReady && !viewStale,
    link,
    view,
    setSendError,
  });
  const composer = useComposerDraft(sessionId ?? "");
  const row =
    listed && view !== EMPTY_SESSION_VIEW
      ? sessions.find((candidate) => candidate.id === view.sessionId)
      : undefined;
  const worktree = useSessionWorktree({ view, row });
  // The app-owned skills capability: the panel gets the open session's catalog rows (the
  // menu filters them) and the chip activation; the preview dialog's read state lives here
  // beside them. The app is the only place allowed to import the connection wrapper.
  const skillCatalog = useSkillCatalog(
    link,
    sessionId,
    composer.text.trimStart().startsWith("/"),
    runtimeReady,
  );
  const skillPreview = useSkillPreview(link, sessionId);
  const { addFiles } = useChatAttachmentBehavior({
    attachments: composer.attachments,
    setAttachments: composer.setAttachments,
    sessionId: sessionId ?? "",
    canAccept: runtimeReady && !view.running,
  });
  const { setChrome } = useSessionChrome();
  // The reader's work-details preferences, hydrated after paint: the panel passes
  // them through to the transcript, which owns the presentation policy.
  const workDetails = useWorkDetailsPreferences();

  // The page publishes the frame's shell facts and its two job paths through the chrome
  // context the header and the page share.
  useSessionChromePublish({ sessionId, view, callSession, setSendError, setChrome });
  // Every host write that is not a prompt submit, plus the compact/goal runners. Stop reads the
  // frame's queue and the page's own echoes before the abort withdraws them.
  const commands = useSessionCommands({
    sessionId,
    callSession,
    composer,
    view,
    pendingSends,
    setSendError,
    setPendingSends,
    stopEpoch,
  });
  // The composer's lazy model catalog read and its submit/command dispatch.
  const submit = useSessionSubmit({
    sessionId,
    callSession,
    loadModels,
    composer,
    view,
    setSendError,
    setTranscriptSubmit,
    setPendingSends,
    commands,
    skills: skillCatalog.skills,
    checkout: worktree.checked,
    stopEpoch,
  });

  // The send journal's one open entry: restored as the draft with a "Not sent" notice, never
  // re-sent on its own.
  const outbox = useComposerOutbox({
    sessionId,
    submission: view.submission,
    onRetry: submit.onRetryOutbox,
  });

  const resolveReferences = useSessionReferences({ sessionId, link });

  /**
   * A branch is a normal fork at one committed entry: the page asks the host, then opens
   * the child. A refusal (a live parent, an unreadable entry) stays on the page's error
   * line; it never replaces the reader's transcript.
   */
  async function branchAtEntry(entryId: string): Promise<void> {
    if (sessionId === undefined || !runtimeReady) return;
    setSendError(null);
    try {
      const child = await forkSession(sessionId, entryId);
      await navigate(`/dashboard/chat/${child}`);
    } catch (cause) {
      setSendError(errorMessage(cause, "The host could not branch this session."));
    }
  }

  const missing =
    listed && sessionId !== undefined && !sessions.some((session) => session.id === sessionId);

  return (
    <div className={styles.sessionView}>
      {/* The host's window facts: the earlier-page control is the host's answer, not
          the page's scroll position, and the omitted-turn count is what keeps the
          loaded turns numbered durably. */}
      <ChatPanel
        view={view}
        transcript={{
          loadingHistory: runtimeReady && view === EMPTY_SESSION_VIEW,
          loadingEarlier,
          onLoadEarlier: () => void onLoadEarlier(),
          pendingTranscriptSubmit: transcriptSubmit !== undefined,
        }}
        composer={{
          text: composer.text,
          attachments: composer.attachments,
          onRemoveAttachment: composer.removeAttachment,
          onAddFiles: addFiles,
          onDraftChange: submit.onDraftChange,
          onSubmit: submit.onSubmit,
          onStop: commands.onStop,
          onCommandPick: submit.onCommandPick,
          resolveReferences,
        }}
        models={{
          models: submit.models,
          modelsError: submit.modelsError,
          modelsLoading: submit.modelsLoading,
          refreshModels: () => void submit.refreshModels(),
          onOpenModels: submit.onOpenModels,
          onSelectModel: commands.onSelectModel,
          onSelectThinking: commands.onSelectThinking,
        }}
        actions={{
          onUpdateQueue: commands.onUpdateQueue,
          onResumeParked: submit.onResumeParked,
          onContinue: commands.onContinue,
          onBranch: branchAtEntry,
          onGoalCommand: commands.runGoal,
          onSelectPermissionPreset: commands.onSelectPermissionPreset,
          onSetPlanMode: commands.onSetPlanMode,
          onApprove: commands.onApprove,
          onDeny: commands.onDeny,
          onReviewPlan: commands.onReviewPlan,
          onDiscussPlan: commands.onDiscussPlan,
          onAnswerQuestion: commands.onAnswerQuestion,
        }}
        skills={{ catalog: skillCatalog.skills, onOpenSkill: skillPreview.openSkill }}
        preferences={workDetails}
        recovered={recovered}
        chrome={{
          error:
            sendError ??
            clientError ??
            (viewStale
              ? "Last received session view may be stale. Runtime actions are blocked until a current view arrives."
              : null) ??
            (missing ? "This session is not in the directory." : null),
          disabled:
            !runtimeReady || viewStale || link === null || sessionId === undefined || missing,
          viewStale,
          pendingQueue: pendingSends,
          heroAccessory: (
            <ChatWorktreeOption
              git={view.git}
              offer={worktree.offer}
              checked={worktree.checked}
              onCheckedChange={worktree.setChecked}
            />
          ),
          outbox,
          onError: setSendError,
        }}
      />
      {/* The preview dialog is the named deviation from upstream's right-sidebar document
          resource: the app owns the read and the open state, the dialog renders it. */}
      <ChatSkillPreview
        open={skillPreview.open}
        onOpenChange={skillPreview.setOpen}
        skill={skillPreview.skill}
        loading={skillPreview.loading}
        error={skillPreview.error}
      />
    </div>
  );
}
export default ChatSessionPage;
