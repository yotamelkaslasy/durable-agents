import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { conversationId, requireConversation } from "@durable-agents/host-session";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

/**
 * The session lifecycle's wire surface: submit and queue, the model/thinking and title
 * writes, abort and acknowledge, compaction, and the command rows. Each method is a
 * thin adapter over `HostSession`; one host fact is read back here, the public UUID
 * into the internal id the lifecycle keys by. An explicit queue `steer` is
 * user-authored current-step input, so it releases the session's live `job_output`
 * waits through the registry; a submit that comes back `queued` does not, because it
 * is a followUp placed at the live run's final boundary for the model's next turn.
 */
export function bindSessionWire(
  services: Pick<
    HostServices,
    | "root"
    | "runtime"
    | "context"
    | "sessions"
    | "sessionCheckout"
    | "jobs"
    | "goal"
    | "resolveSession"
    | "presentation"
    | "view"
  >,
): Pick<
  Host,
  | "submit"
  | "submitSession"
  | "recoveredInputsPage"
  | "resubmitRecoveredInput"
  | "continueRun"
  | "updateQueue"
  | "listSessions"
  | "watchSessionsChanged"
  | "setModel"
  | "setThinking"
  | "renameSession"
  | "abort"
  | "acknowledgeRun"
  | "sessionModel"
  | "compact"
  | "commands"
> {
  const {
    root,
    runtime,
    context,
    sessions,
    sessionCheckout,
    jobs,
    goal,
    resolveSession,
    presentation,
    view,
  } = services;
  return {
    // A queued submit is not current-step input: the browser's message becomes a
    // followUp placed at the live run's final boundary, so it must not end a wait.
    submit: async (
      text,
      requestId,
      attachments = [],
      callerContext = BACKGROUND_CONTEXT,
      clientTimeZone,
      checkout = false,
    ) => {
      await sessionCheckout({ conversationId: root.id, context: callerContext, checkout });
      if (checkout) presentation.refreshSession(root.id);
      return sessions.submit(
        String(root.id),
        text,
        requestId,
        attachments,
        callerContext,
        clientTimeZone,
      );
    },
    submitSession: async (
      id,
      text,
      requestId,
      attachments = [],
      callerContext = BACKGROUND_CONTEXT,
      clientTimeZone,
      checkout = false,
    ) => {
      const conversationId = resolveSession(id);
      await sessionCheckout({ conversationId, context: callerContext, checkout });
      if (checkout) presentation.refreshSession(conversationId);
      return sessions.submit(
        String(conversationId),
        text,
        requestId,
        attachments,
        callerContext,
        clientTimeZone,
      );
    },
    recoveredInputsPage: (id, request) => {
      resolveSession(id);
      // The provider owns the identity lookup and uses the public UUID to scope
      // cursor validation; never pass its internal conversation id as a session id.
      return sessions.recoveredInputsPage(id, request);
    },
    resubmitRecoveredInput: (id, request) => {
      resolveSession(id);
      // The provider reads the original archived inbox item and its stable request id.
      // Neither the preview text nor attachments can be reconstructed at this seam.
      return sessions.resubmitRecoveredInput(id, request);
    },
    // A continue is the run-end marker's one write: the host admits the run on the context
    // as it is. It places no entry, so no wait-release or queue bookkeeping applies.
    continueRun: (id) => sessions.continueRun(String(resolveSession(id))),
    updateQueue: async (id, itemId, action) => {
      const sessionId = String(resolveSession(id));
      await sessions.updateQueue(sessionId, itemId, action);
      // An explicit steer puts the queued row into the live run as current-step input.
      // A remove does not, and an edit is not distinguishable from the row's mode here:
      // editing a follow-up row replaces it, while editing a steer row re-submits
      // current-step input without releasing a wait (the note records that residual).
      if (action.kind === "steer") jobs.notifyUserInput(sessionId);
    },
    listSessions: () => sessions.list(),
    watchSessionsChanged: (listener) => view.subscribeSessions(listener),
    setModel: (id, nextModelId) => sessions.setModel(String(resolveSession(id)), nextModelId),
    setThinking: (id, level) => sessions.setThinking(String(resolveSession(id)), level),
    renameSession: (id, title) => sessions.rename(String(resolveSession(id)), title),
    abort: async (id) => {
      const sessionId = String(resolveSession(id));
      // A stopped run is not continued on its own: the goal stays durable, but this
      // process stops driving it until the reader resumes it with /goal resume.
      goal.disarm(conversationId(sessionId));
      await sessions.abort(sessionId);
    },
    acknowledgeRun: (id) => sessions.acknowledgeRun(String(resolveSession(id))),
    sessionModel: (id) => sessions.sessionModel(String(resolveSession(id))),
    compact: (id, instructions) => sessions.compact(String(resolveSession(id)), instructions),
    commands: async (id) => {
      const found = await requireConversation(runtime, context, String(resolveSession(id)));
      await presentation.rememberCommands(found.id);
      return view.commandsFor(found.id) ?? [];
    },
  };
}
