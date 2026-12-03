import type { Context } from "@earendil-works/chord/context";
import {
  InboxDoc,
  type Conversation,
  type ConversationId,
  type SubmissionRecord,
} from "@earendil-works/pi-durable";
import {
  SCHEDULE_ENTRY_KIND,
  SCHEDULE_FORM,
  SCHEDULE_SOURCE,
  type ScheduleDeliveryEntryData,
} from "@durable-agents/contracts";
import {
  isoInstant,
  ScheduleError,
  ScheduleProvider,
  ScheduleRuntime,
  type ScheduleAdmission,
  type ScheduleClearTimer,
  type ScheduleDeliveryPort,
  type ScheduleDeliveryResult,
  type ScheduleSetTimer,
  type ScheduleTarget,
  type ScheduleTask,
} from "@durable-agents/host-schedule";
import {
  conversationId,
  type HostConversationContext,
  type SessionRuntime as Runtime,
} from "@durable-agents/host-session";
import type { HostWorkspaceRegistry } from "@durable-agents/host-workspace";
import type { Presentation } from "../view/presentation.js";
import type { WorkspaceSessionCreation } from "./session-creation.js";

interface ScheduleTargetDeps {
  readonly schedule: ScheduleProvider;
  readonly runtime: Runtime;
  readonly context: Context;
  readonly workspace: HostWorkspaceRegistry;
  readonly resolveSession: (id: string) => ConversationId;
  readonly rootConversationId: string;
  readonly isDeletedSession: (id: string) => boolean;
}

/** The scheduler is prepared before resume; delivery starts only after all host ports bind. */
export interface ScheduleOpenDeps extends ScheduleTargetDeps {
  readonly presentation: Presentation;
  readonly conversationContext: HostConversationContext;
  /** Unqueued: delivery already holds the shared host operation lane. */
  readonly createWorkspaceSession: (input: WorkspaceSessionCreation) => Promise<string>;
  readonly report: (error: unknown) => void;
  readonly now?: () => number;
  readonly setTimer?: ScheduleSetTimer;
  readonly clearTimer?: ScheduleClearTimer;
  /** Recovery attaches the runtime without starting scheduled deliveries. */
  readonly start?: boolean;
}

async function rootRoute(
  deps: ScheduleTargetDeps,
): Promise<{ providerId: string; modelId: string }> {
  const root = await deps.runtime.conversation(
    conversationId(deps.rootConversationId),
    deps.context,
  );
  const model = root === undefined ? undefined : (await root.agent(deps.context)).model;
  if (model === undefined || model.provider.trim() === "" || model.modelId.trim() === "") {
    throw new ScheduleError(
      "the root session has no model route for a new scheduled session",
      "SCHEDULE_INVALID_TARGET",
    );
  }
  return { providerId: model.provider, modelId: model.modelId };
}

function archived(deps: ScheduleTargetDeps, id: string): boolean {
  return deps.workspace.view().archivedSessionIds.includes(id);
}

async function targetConversation(
  deps: ScheduleTargetDeps,
  sessionId: string,
): Promise<Conversation> {
  if (archived(deps, sessionId)) {
    throw new ScheduleError(
      `schedule target session ${JSON.stringify(sessionId)} is archived`,
      "SCHEDULE_TARGET_ARCHIVED",
    );
  }
  let id: ConversationId;
  try {
    id = deps.resolveSession(sessionId);
  } catch {
    throw new ScheduleError(
      `schedule target session ${JSON.stringify(sessionId)} is unknown, deleted or refused`,
      "SCHEDULE_INVALID_TARGET",
    );
  }
  const conversation = await deps.runtime.conversation(id, deps.context);
  if (conversation === undefined)
    throw new ScheduleError(
      `schedule target session ${JSON.stringify(sessionId)} is unavailable`,
      "SCHEDULE_INVALID_TARGET",
    );
  return conversation;
}

async function validateTarget(deps: ScheduleTargetDeps, target: ScheduleTarget): Promise<void> {
  if (target.kind === "session") {
    await targetConversation(deps, target.sessionId);
    return;
  }
  if (target.kind === "new_once" && target.sessionId !== undefined) {
    await targetConversation(deps, target.sessionId);
    return;
  }
  const row = deps.workspace
    .view()
    .workspaces.find((candidate) => candidate.workspaceId === target.workspaceId);
  if (row === undefined)
    throw new ScheduleError(
      `schedule target workspace ${JSON.stringify(target.workspaceId)} is unknown`,
      "SCHEDULE_INVALID_TARGET",
    );
  await rootRoute(deps);
}

/** Strict load and referent reconciliation happen before any resumed tool can read schedules. */
export async function prepareSchedule(deps: ScheduleTargetDeps): Promise<void> {
  deps.schedule.setTargetValidator((target) => validateTarget(deps, target));
  await deps.schedule.open();
  await deps.schedule.operations.run(async () => {
    for (const task of deps.schedule.tasks()) {
      const target = task.target;
      const sessionId =
        target.kind === "session" || target.kind === "new_once" ? target.sessionId : undefined;
      if (sessionId !== undefined && deps.isDeletedSession(sessionId)) {
        await deps.schedule.inOperation.pruneSession(sessionId, "delete");
      } else if (sessionId !== undefined && archived(deps, sessionId)) {
        await deps.schedule.inOperation.pruneSession(sessionId, "archive");
      } else {
        try {
          await validateTarget(deps, target);
        } catch (error) {
          if (error instanceof ScheduleError)
            throw new ScheduleError(
              `da.schedule task ${JSON.stringify(task.id)} target: ${error.message}`,
              error.code,
            );
          throw error;
        }
      }
    }
  });
}

/** Attach only after lifecycle/delegation bind; no timer is started by strict load itself. */
export function openSchedule(deps: ScheduleOpenDeps): ScheduleRuntime {
  const runtime = new ScheduleRuntime({
    store: deps.schedule.inOperation,
    operations: deps.schedule.operations,
    delivery: createScheduleDelivery(deps),
    report: deps.report,
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.setTimer === undefined ? {} : { setTimer: deps.setTimer }),
    ...(deps.clearTimer === undefined ? {} : { clearTimer: deps.clearTimer }),
  });
  deps.schedule.attachRuntime(runtime);
  void deps.runtime.closed
    .then(() => deps.schedule.dispose())
    .catch((error: unknown) => {
      try {
        deps.report(error);
      } catch {
        /* Failure reporting cannot keep a closed runtime alive. */
      }
    });
  if (deps.start !== false) runtime.requestDrive();
  return runtime;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A terminal snapshot proves admission, not the original placement mode or a successful answer. */
export function scheduleAdmission(record: SubmissionRecord): ScheduleAdmission {
  switch (record.status) {
    case "placed":
      return "placed";
    case "queued":
      return "queued";
    case "done":
    case "unanswered":
      return "already-admitted";
    default:
      return assertNever(record);
  }
}

/** The app's delivery port; every method executes within the shared host operation lane. */
export function createScheduleDelivery(deps: ScheduleOpenDeps): ScheduleDeliveryPort {
  const { runtime, context, schedule } = deps;
  const now = deps.now ?? (() => Date.now());
  const submit = async (
    conversation: Conversation,
    sessionId: string,
    task: ScheduleTask,
    occurrenceAt: string,
  ): Promise<ScheduleDeliveryResult> => {
    await deps.conversationContext.ensureSessionContext(conversation);
    const data = {
      source: SCHEDULE_SOURCE,
      producer: "host",
      form: SCHEDULE_FORM,
      timestamp: now(),
      taskId: task.id,
      occurrenceAt,
    } satisfies ScheduleDeliveryEntryData;
    const submission = await conversation.submit(
      {
        type: "input",
        content: task.record.prompt,
        entry: { kind: SCHEDULE_ENTRY_KIND, data },
        whenBusy: "followUp",
        requestId: `schedule:${task.id}:${occurrenceAt}`,
      },
      context,
    );
    const admitted = scheduleAdmission(await submission.status(context));
    deps.presentation.refreshSession(conversation.id);
    return {
      messageId: String(submission.id),
      sessionId,
      admitted,
      deliveredAt: isoInstant(now()),
    };
  };
  return {
    async hasUnconsumed(task): Promise<boolean> {
      if (task.target.kind === "new") return false;
      const sessionId = task.target.sessionId;
      if (sessionId === undefined) return false;
      const conversation = await targetConversation(deps, sessionId);
      const inbox = await runtime.snapshot(InboxDoc, conversation.id, context);
      return (
        inbox?.items.some(
          (item) =>
            item.mode !== "write" &&
            item.entry?.kind === SCHEDULE_ENTRY_KIND &&
            isRecord(item.entry.data) &&
            item.entry.data["taskId"] === task.id,
        ) ?? false
      );
    },
    async deliver(task, occurrenceAt): Promise<ScheduleDeliveryResult> {
      let sessionId: string;
      switch (task.target.kind) {
        case "session":
          sessionId = task.target.sessionId;
          break;
        case "new_once":
        case "new": {
          sessionId =
            task.target.kind === "new_once" && task.target.sessionId !== undefined
              ? task.target.sessionId
              : await deps.createWorkspaceSession({
                  workspaceId: task.target.workspaceId,
                  title: task.record.title,
                  route: await rootRoute(deps),
                });
          if (task.target.kind === "new_once" && task.target.sessionId === undefined) {
            // Separate global commit before input admission. Creation->reservation is still at-least-once.
            await schedule.inOperation.reserveSession(task.id, sessionId);
          }
          break;
        }
        default:
          return assertNever(task.target);
      }
      return submit(await targetConversation(deps, sessionId), sessionId, task, occurrenceAt);
    },
  };
}

function assertNever(value: never): never {
  throw new TypeError(`unexpected schedule variant: ${String(value)}`);
}
