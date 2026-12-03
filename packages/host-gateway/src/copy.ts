import type {
  HostFailure,
  HostHealthView,
  HostRecoveryResult,
  PromptInspectionView,
  RecoveredInputPage,
  RecoveredInputPreview,
  ScheduleTaskView,
  SessionSummary,
  SessionView,
  SourcedContextFacts,
  SourcedContextView,
  WorkspaceRowView,
} from "@durable-agents/contracts";

/** Health stays process-owned; no mutable controller object crosses the wire. */
function copyHostFailure(failure: HostFailure): HostFailure {
  const location = failure.file === undefined ? { field: failure.field } : { file: failure.file };
  switch (failure.code) {
    case "SESSION_JOURNAL_APPEND_FAILED":
      return {
        ...location,
        code: failure.code,
        diagnostic: failure.diagnostic,
        attempts: failure.attempts,
      };
    case "SESSION_JOURNAL_RECOVERY_FAILED":
    case "HOST_RECOVERY_OPEN_FAILED":
    case "HOST_RECOVERY_DRAIN_FAILED":
    case "HOST_RECOVERY_CLEANUP_INCOMPLETE":
      return {
        ...location,
        code: failure.code,
        diagnostic: failure.diagnostic,
        phase: failure.phase,
      };
    case "SESSION_JOURNAL_SYNC_FAILED":
    case "HOST_UNCLEAN_SHUTDOWN":
    case "HOST_RUNTIME_FAILED":
      return { ...location, code: failure.code, diagnostic: failure.diagnostic };
    default:
      return assertNever(failure);
  }
}

export function copyHostHealth(health: HostHealthView): HostHealthView {
  switch (health.kind) {
    case "ready":
    case "closing":
      return { kind: health.kind, generation: health.generation };
    case "recovering":
      return {
        kind: health.kind,
        generation: health.generation,
        recoveryToken: health.recoveryToken,
        failure: copyHostFailure(health.failure),
      };
    case "unavailable":
      return health.recoveryAllowed
        ? {
            kind: health.kind,
            generation: health.generation,
            failure: copyHostFailure(health.failure),
            recoveryAllowed: true,
            recoveryToken: health.recoveryToken,
          }
        : {
            kind: health.kind,
            generation: health.generation,
            failure: copyHostFailure(health.failure),
            recoveryAllowed: false,
          };
    default:
      return assertNever(health);
  }
}

export function copyHostRecoveryResult(result: HostRecoveryResult): HostRecoveryResult {
  switch (result.kind) {
    case "accepted":
      return {
        kind: result.kind,
        fromGeneration: result.fromGeneration,
        recoveryToken: result.recoveryToken,
      };
    case "settled": {
      const outcome = result.outcome;
      switch (outcome.kind) {
        case "ready":
          return {
            kind: result.kind,
            fromGeneration: result.fromGeneration,
            recoveryToken: result.recoveryToken,
            outcome: { kind: "ready", generation: outcome.generation },
          };
        case "failed":
          return {
            kind: result.kind,
            fromGeneration: result.fromGeneration,
            recoveryToken: result.recoveryToken,
            outcome: { kind: "failed", failure: copyHostFailure(outcome.failure) },
          };
        case "cancelled":
          return {
            kind: result.kind,
            fromGeneration: result.fromGeneration,
            recoveryToken: result.recoveryToken,
            outcome: { kind: "cancelled", reason: outcome.reason },
          };
        default:
          return assertNever(outcome);
      }
    }
    case "refused":
      return {
        kind: result.kind,
        code: result.code,
        field: result.field,
        diagnostic: result.diagnostic,
      };
    default:
      return assertNever(result);
  }
}

function copyRecoveredInputPreview(input: RecoveredInputPreview): RecoveredInputPreview {
  return {
    id: input.id,
    text: input.text,
    attachmentCount: input.attachmentCount,
    source: input.source,
  };
}

export function copyRecoveredInputPage(page: RecoveredInputPage) {
  return {
    items: page.items.map(copyRecoveredInputPreview),
    total: page.total,
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  };
}

export function copySummary(session: SessionSummary): SessionSummary {
  return {
    id: session.id,
    role: session.role,
    createdAt: session.createdAt,
    ...(session.parentId === undefined ? {} : { parentId: session.parentId }),
    ...(session.origin === undefined ? {} : { origin: session.origin }),
    ...(session.title === undefined ? {} : { title: session.title }),
    ...(session.workspace === undefined
      ? {}
      : {
          workspace: {
            path: session.workspace.path,
            ...(session.workspace.name === undefined ? {} : { name: session.workspace.name }),
          },
        }),
    ...(session.archived === true ? { archived: true } : {}),
    ...(session.runStatus === undefined ? {} : { runStatus: session.runStatus }),
    // The rail's completed reminder; absent is no reminder, never a false field.
    ...(session.completionUnread === true ? { completionUnread: true } : {}),
    ...(session.updatedAt === undefined ? {} : { updatedAt: session.updatedAt }),
    // Presence is `!== undefined`: a recorded zero is a fact, not an absence.
    ...(session.usageTokens === undefined ? {} : { usageTokens: session.usageTokens }),
  };
}

/** Copies every field of one registry row: a forgotten field silently drops on the wire. */
export function copyWorkspaceRow(row: WorkspaceRowView): WorkspaceRowView {
  return {
    workspaceId: row.workspaceId,
    path: row.path,
    title: row.title,
    sessionIds: [...row.sessionIds],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Copies one scheduled task field by field, receipts included. */
export function copyScheduleTask(task: ScheduleTaskView): ScheduleTaskView {
  return {
    id: task.id,
    title: task.title,
    prompt: task.prompt,
    record: copyScheduleTiming(task.record),
    target: copyScheduleTarget(task.target),
    status: task.status,
    ...(task.nextScheduledAt === undefined ? {} : { nextScheduledAt: task.nextScheduledAt }),
    ...(task.lastDelivery === undefined
      ? {}
      : { lastDelivery: copyScheduleDelivery(task.lastDelivery) }),
    deliveries: task.deliveries.map(copyScheduleDelivery),
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

function copyScheduleTiming(record: ScheduleTaskView["record"]): ScheduleTaskView["record"] {
  switch (record.kind) {
    case "at":
      return { kind: "at", scheduledAt: record.scheduledAt };
    case "after":
      return { kind: "after", afterSeconds: record.afterSeconds, scheduledAt: record.scheduledAt };
    case "every":
      return { kind: "every", everySeconds: record.everySeconds, scheduledAt: record.scheduledAt };
    case "daily":
      return {
        kind: "daily",
        time: record.time,
        timeZone: record.timeZone,
        scheduledAt: record.scheduledAt,
      };
    case "weekly":
      return {
        kind: "weekly",
        time: record.time,
        timeZone: record.timeZone,
        weekdays: [...record.weekdays],
        scheduledAt: record.scheduledAt,
      };
    case "cron":
      return {
        kind: "cron",
        expression: record.expression,
        timeZone: record.timeZone,
        scheduledAt: record.scheduledAt,
      };
    case "rrule":
      return { kind: "rrule", rrule: record.rrule, scheduledAt: record.scheduledAt };
    default:
      return assertNever(record);
  }
}

function copyScheduleTarget(target: ScheduleTaskView["target"]): ScheduleTaskView["target"] {
  switch (target.kind) {
    case "session":
      return { kind: "session", sessionId: target.sessionId };
    case "new_once":
      return target.sessionId === undefined
        ? { kind: "new_once", workspaceId: target.workspaceId }
        : { kind: "new_once", workspaceId: target.workspaceId, sessionId: target.sessionId };
    case "new":
      return { kind: "new", workspaceId: target.workspaceId };
    default:
      return assertNever(target);
  }
}

function copyScheduleDelivery(
  delivery: ScheduleTaskView["deliveries"][number],
): ScheduleTaskView["deliveries"][number] {
  return {
    occurrenceAt: delivery.occurrenceAt,
    deliveredAt: delivery.deliveredAt,
    messageId: delivery.messageId,
    sessionId: delivery.sessionId,
    admitted: delivery.admitted,
  };
}

function assertNever(value: never): never {
  throw new Error(`unhandled schedule view: ${String(value)}`);
}

/** The frame a session shows before its feed opens. Turns and commands stay absent. */
export function emptyView(id: string): SessionView {
  return {
    sessionId: id,
    entries: [],
    running: false,
    usage: null,
    model: null,
    thinkingLevel: "off",
    thinkingLevels: ["off"],
    blank: true,
  };
}

/**
 * Copies one sourced context fact field by field: the optional provenance lists
 * are rebuilt, so a wire object never aliases the host's view, and a key a later
 * release adds never reaches the page unnoticed. Old entries copy as the same
 * three fields they always have.
 */
function copySourcedContext(context: SourcedContextView): SourcedContextView {
  return {
    source: context.source,
    producer: context.producer,
    timestamp: context.timestamp,
    ...(context.form === undefined ? {} : { form: context.form }),
    ...(context.baseline === undefined ? {} : { baseline: context.baseline }),
    ...(context.changes === undefined
      ? {}
      : {
          changes: context.changes.map((change) => ({
            action: change.action,
            path: change.path,
            ...(change.scope === undefined ? {} : { scope: change.scope }),
          })),
        }),
    ...(context.sections === undefined
      ? {}
      : { sections: context.sections.map((section) => ({ name: section.name })) }),
    ...(context.references === undefined
      ? {}
      : {
          references: context.references.map((reference) => ({
            sessionId: reference.sessionId,
            label: reference.label,
            stats: {
              compacted: reference.stats.compacted,
              originalMessages: reference.stats.originalMessages,
              retainedMessages: reference.stats.retainedMessages,
              omittedMessages: reference.stats.omittedMessages,
              omittedBytes: reference.stats.omittedBytes,
              truncated: reference.stats.truncated,
            },
          })),
        }),
    ...(context.skills === undefined ? {} : { skills: [...context.skills] }),
    ...(context.sourceFacts === undefined
      ? {}
      : { sourceFacts: copySourceFacts(context.sourceFacts) }),
  };

  function copySourceFacts(facts: SourcedContextFacts): SourcedContextFacts {
    switch (facts.kind) {
      case "job":
        return {
          kind: facts.kind,
          jobId: facts.jobId,
          jobKind: facts.jobKind,
          label: facts.label,
          status: facts.status,
          ...(facts.exitCode === undefined ? {} : { exitCode: facts.exitCode }),
          ...(facts.detail === undefined ? {} : { detail: facts.detail }),
        };
      case "subagent":
        return {
          kind: facts.kind,
          senderSessionId: facts.senderSessionId,
          ...(facts.senderLabel === undefined ? {} : { senderLabel: facts.senderLabel }),
          summary: facts.summary,
          ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
          ...(facts.interruptReason === undefined
            ? {}
            : { interruptReason: facts.interruptReason }),
        };
      case "agent":
        return {
          kind: facts.kind,
          senderSessionId: facts.senderSessionId,
          ...(facts.senderLabel === undefined ? {} : { senderLabel: facts.senderLabel }),
        };
      case "schedule":
        return { kind: facts.kind, taskId: facts.taskId, occurrenceAt: facts.occurrenceAt };
      default:
        return assertNever(facts);
    }
  }
}

/** Copies only the fields the wire carries, so an unknown key never reaches the page. */
/** Copies one prompt surface: its lists are rebuilt, so a wire object never aliases the view. */
function copyPromptInspection(prompt: PromptInspectionView): PromptInspectionView {
  return {
    sections: prompt.sections.map((section) => ({ ...section })),
    toolDeclarationCount: prompt.toolDeclarationCount,
    ...(prompt.tools === undefined
      ? {}
      : {
          tools: prompt.tools.map((tool) => ({
            ...tool,
            ...(tool.parameters === undefined ? {} : { parameters: { ...tool.parameters } }),
          })),
        }),
  };
}

export function copyView(view: SessionView): SessionView {
  return {
    sessionId: view.sessionId,
    ...(view.hasMoreEarlier === true ? { hasMoreEarlier: true } : {}),
    ...(view.omittedTurns === undefined ? {} : { omittedTurns: view.omittedTurns }),
    entries: view.entries.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      text: entry.text,
      ...(entry.time === undefined ? {} : { time: entry.time }),
      ...(entry.thinking === undefined ? {} : { thinking: entry.thinking }),
      ...(entry.partial === undefined ? {} : { partial: entry.partial }),
      ...(entry.stopReason === undefined ? {} : { stopReason: entry.stopReason }),
      ...(entry.error === undefined ? {} : { error: entry.error }),
      ...(entry.tools === undefined
        ? {}
        : {
            tools: entry.tools.map((tool) => ({
              id: tool.id,
              name: tool.name,
              rowState: tool.rowState,
              input: tool.input,
              ...(tool.output === undefined ? {} : { output: tool.output }),
              ...(tool.outcome === undefined ? {} : { outcome: tool.outcome }),
              ...(tool.details === undefined ? {} : { details: tool.details }),
              ...(tool.diagnostics === undefined ? {} : { diagnostics: [...tool.diagnostics] }),
              ...(tool.durationMs === undefined ? {} : { durationMs: tool.durationMs }),
              ...(tool.startedAt === undefined ? {} : { startedAt: tool.startedAt }),
              ...(tool.live === undefined ? {} : { live: { ...tool.live } }),
            })),
          }),
      ...(entry.compaction === undefined
        ? {}
        : {
            compaction: {
              manual: entry.compaction.manual,
              ...(entry.compaction.reason === undefined ? {} : { reason: entry.compaction.reason }),
              ...(entry.compaction.summary === undefined
                ? {}
                : { summary: entry.compaction.summary }),
              ...(entry.compaction.shadowedCount === undefined
                ? {}
                : { shadowedCount: entry.compaction.shadowedCount }),
              ...(entry.compaction.shadowedTokens === undefined
                ? {}
                : { shadowedTokens: entry.compaction.shadowedTokens }),
            },
          }),
      ...(entry.context === undefined ? {} : { context: copySourcedContext(entry.context) }),
      ...(entry.skillInvocation === undefined
        ? {}
        : { skillInvocation: { name: entry.skillInvocation.name } }),
      ...(entry.skillNames === undefined ? {} : { skillNames: [...entry.skillNames] }),
    })),
    running: view.running,
    // The dock's rows: absent is an empty inbox. Each row is copied field by field so an
    // unknown key never reaches the page.
    ...(view.queue === undefined
      ? {}
      : {
          queue: view.queue.map((item) => ({
            id: item.id,
            mode: item.mode,
            text: item.text,
            ...(item.attachments === undefined ? {} : { attachments: item.attachments }),
          })),
        }),
    ...(view.recoveredInputs === undefined
      ? {}
      : { recoveredInputs: view.recoveredInputs.map(copyRecoveredInputPreview) }),
    ...(view.submission === undefined
      ? {}
      : {
          submission: {
            requestId: view.submission.requestId,
            submissionId: view.submission.submissionId,
          },
        }),
    ...(view.contextPressure === undefined
      ? {}
      : {
          contextPressure: {
            ...(view.contextPressure.pressureTokens === undefined
              ? {}
              : { pressureTokens: view.contextPressure.pressureTokens }),
            ...(view.contextPressure.projectedTokens === undefined
              ? {}
              : { projectedTokens: view.contextPressure.projectedTokens }),
            ...(view.contextPressure.contextWindow === undefined
              ? {}
              : { contextWindow: view.contextPressure.contextWindow }),
          },
        }),
    ...(view.contextBreakdown === undefined
      ? {}
      : {
          contextBreakdown: {
            ...(view.contextBreakdown.systemTokens === undefined
              ? {}
              : { systemTokens: view.contextBreakdown.systemTokens }),
            ...(view.contextBreakdown.toolsTokens === undefined
              ? {}
              : { toolsTokens: view.contextBreakdown.toolsTokens }),
            messageTokens: view.contextBreakdown.messageTokens,
          },
        }),
    ...(view.tokenMeasurement === undefined
      ? {}
      : {
          tokenMeasurement: {
            logRevision: view.tokenMeasurement.logRevision,
            baseline: view.tokenMeasurement.baseline,
            baselineTokens: view.tokenMeasurement.baselineTokens,
            surfaceDeltaTokens: view.tokenMeasurement.surfaceDeltaTokens,
            totalTokens: view.tokenMeasurement.totalTokens,
            surfaceTokens: view.tokenMeasurement.surfaceTokens,
          },
        }),
    ...(view.runStatus === undefined ? {} : { runStatus: view.runStatus }),
    usage:
      view.usage === null
        ? null
        : {
            input: view.usage.input,
            output: view.usage.output,
            ...(view.usage.cacheRead === undefined ? {} : { cacheRead: view.usage.cacheRead }),
            ...(view.usage.cacheWrite === undefined ? {} : { cacheWrite: view.usage.cacheWrite }),
            ...(view.usage.reasoning === undefined ? {} : { reasoning: view.usage.reasoning }),
            cost: view.usage.cost,
            costFromProvider: view.usage.costFromProvider,
          },
    model:
      view.model === null
        ? null
        : {
            provider: view.model.provider,
            modelId: view.model.modelId,
            name: view.model.name,
            contextWindow: view.model.contextWindow,
          },
    ...(view.title === undefined ? {} : { title: view.title }),
    blank: view.blank,
    thinkingLevel: view.thinkingLevel,
    thinkingLevels: [...view.thinkingLevels],
    ...(view.turns === undefined
      ? {}
      : {
          turns: view.turns.map((turn) => ({
            index: turn.index,
            kind: turn.kind,
            ...(turn.round === undefined ? {} : { round: turn.round }),
            ...(turn.openedAt === undefined ? {} : { openedAt: turn.openedAt }),
            ...(turn.closedAt === undefined ? {} : { closedAt: turn.closedAt }),
            ...(turn.ranMs === undefined ? {} : { ranMs: turn.ranMs }),
            ...(turn.steps === undefined ? {} : { steps: turn.steps }),
            ...(turn.inputTokens === undefined ? {} : { inputTokens: turn.inputTokens }),
            ...(turn.outputTokens === undefined ? {} : { outputTokens: turn.outputTokens }),
            ...(turn.cacheRead === undefined ? {} : { cacheRead: turn.cacheRead }),
            ...(turn.cacheWrite === undefined ? {} : { cacheWrite: turn.cacheWrite }),
            ...(turn.cost === undefined ? {} : { cost: turn.cost }),
            ...(turn.delivered === undefined
              ? {}
              : { delivered: turn.delivered.map((file) => ({ ...file })) }),
          })),
        }),
    ...(view.requests === undefined
      ? {}
      : {
          requests: view.requests.map((request) => ({
            index: request.index,
            id: request.id,
            entryId: request.entryId,
            messageIndex: request.messageIndex,
            ...(request.turnIndex === undefined ? {} : { turnIndex: request.turnIndex }),
            ...(request.startedAt === undefined ? {} : { startedAt: request.startedAt }),
            ...(request.durationMs === undefined ? {} : { durationMs: request.durationMs }),
            ...(request.ttftMs === undefined ? {} : { ttftMs: request.ttftMs }),
            ...(request.generationMs === undefined ? {} : { generationMs: request.generationMs }),
            ...(request.stopReason === undefined ? {} : { stopReason: request.stopReason }),
            ...(request.error === undefined ? {} : { error: request.error }),
            ...(request.usage === undefined
              ? {}
              : {
                  usage: {
                    input: request.usage.input,
                    output: request.usage.output,
                    cacheRead: request.usage.cacheRead,
                    cacheWrite: request.usage.cacheWrite,
                    totalTokens: request.usage.totalTokens,
                    cost: request.usage.cost,
                    costFromProvider: request.usage.costFromProvider,
                    ...(request.usage.cacheWrite1h === undefined
                      ? {}
                      : { cacheWrite1h: request.usage.cacheWrite1h }),
                    ...(request.usage.reasoning === undefined
                      ? {}
                      : { reasoning: request.usage.reasoning }),
                  },
                }),
            ...(request.provider === undefined ? {} : { provider: request.provider }),
            ...(request.model === undefined ? {} : { model: request.model }),
            ...(request.responseModel === undefined
              ? {}
              : { responseModel: request.responseModel }),
            ...(request.thinkingLevel === undefined
              ? {}
              : { thinkingLevel: request.thinkingLevel }),
            ...(request.providerThinkingLevel === undefined
              ? {}
              : { providerThinkingLevel: request.providerThinkingLevel }),
            ...(request.maxTokens === undefined ? {} : { maxTokens: request.maxTokens }),
            ...(request.promptVersion === undefined
              ? {}
              : { promptVersion: request.promptVersion }),
          })),
        }),
    ...(view.promptSnapshots === undefined
      ? {}
      : { promptSnapshots: view.promptSnapshots.map(copyPromptInspection) }),
    ...(view.sessionStats === undefined
      ? {}
      : {
          sessionStats: {
            turns: view.sessionStats.turns,
            steps: view.sessionStats.steps,
            llmMs: view.sessionStats.llmMs,
            toolMs: view.sessionStats.toolMs,
            ttftMs: view.sessionStats.ttftMs,
            ttftSteps: view.sessionStats.ttftSteps,
            decodeMs: view.sessionStats.decodeMs,
            decodeTokens: view.sessionStats.decodeTokens,
          },
        }),
    ...(view.commands === undefined
      ? {}
      : {
          commands: view.commands.map((command) => ({
            id: command.id,
            command: command.command,
            state: command.state,
            summary: command.summary,
            createdAt: command.createdAt,
            ...(command.outcome === undefined ? {} : { outcome: command.outcome }),
            ...(command.source === undefined ? {} : { source: command.source }),
            ...(command.anchorEntryId === undefined
              ? {}
              : { anchorEntryId: command.anchorEntryId }),
          })),
        }),
    ...(view.workspace === undefined
      ? {}
      : {
          workspace: {
            path: view.workspace.path,
            ...(view.workspace.name === undefined ? {} : { name: view.workspace.name }),
          },
        }),
    // The observed checkout: the header chip and the composer's already-in-a-checkout state
    // read it, and this copy is their only wire path. Absent at the bound root.
    ...(view.checkout === undefined
      ? {}
      : { checkout: { path: view.checkout.path, branch: view.checkout.branch } }),
    ...(view.git === undefined
      ? {}
      : {
          git: {
            ...(view.git.branch === undefined ? {} : { branch: view.git.branch }),
            ...(view.git.repository === undefined ? {} : { repository: view.git.repository }),
            ...(view.git.workspaceIsRoot === undefined
              ? {}
              : { workspaceIsRoot: view.git.workspaceIsRoot }),
            ...(view.git.head === undefined ? {} : { head: view.git.head }),
            changes: view.git.changes.map((change) => ({
              path: change.path,
              status: change.status,
              ...(change.added === undefined ? {} : { added: change.added }),
              ...(change.deleted === undefined ? {} : { deleted: change.deleted }),
              binary: change.binary,
              modeOnly: change.modeOnly,
            })),
            total: view.git.total,
            omitted: view.git.omitted,
            truncated: view.git.truncated,
          },
        }),
    ...(view.gitError === undefined ? {} : { gitError: view.gitError }),
    ...(view.compactionRequests === undefined
      ? {}
      : {
          compactionRequests: view.compactionRequests.map((request) => ({
            id: request.id,
            status: request.status,
            blocking: request.blocking,
            ...(request.reason === undefined ? {} : { reason: request.reason }),
            ...(request.attempt === undefined ? {} : { attempt: request.attempt }),
            ...(request.startedAt === undefined ? {} : { startedAt: request.startedAt }),
            ...(request.completedAt === undefined ? {} : { completedAt: request.completedAt }),
            ...(request.error === undefined ? {} : { error: request.error }),
            ...(request.summary === undefined ? {} : { summary: request.summary }),
            ...(request.checkpointEntryId === undefined
              ? {}
              : { checkpointEntryId: request.checkpointEntryId }),
            ...(request.anchorEntryId === undefined
              ? {}
              : { anchorEntryId: request.anchorEntryId }),
          })),
        }),
    ...(view.todos === undefined ? {} : { todos: view.todos.map((todo) => ({ ...todo })) }),
    ...(view.presented === undefined
      ? {}
      : { presented: { files: view.presented.files.map((file) => ({ ...file })) } }),
    ...(view.jobs === undefined
      ? {}
      : {
          jobs: view.jobs.map((job) => ({
            id: job.id,
            kind: job.kind,
            label: job.label,
            // The producer's live progress line: a field dropped here is progress the page
            // never shows. Settlement clears it on the record, so a settled row copies none.
            ...(job.progress === undefined ? {} : { progress: job.progress }),
            origin: job.origin,
            status: job.status,
            startedAt: job.startedAt,
            ...(job.finishedAt === undefined ? {} : { finishedAt: job.finishedAt }),
            ...(job.exitCode === undefined ? {} : { exitCode: job.exitCode }),
            ...(job.detail === undefined ? {} : { detail: job.detail }),
            // The page gates the output disclosure on total and anchors its coordinate
            // read at earliest; dropping this row fact hides the ring from the page.
            output: {
              total: job.output.total,
              earliest: job.output.earliest,
              ...(job.output.spillPaths === undefined
                ? {}
                : { spillPaths: [...job.output.spillPaths] }),
            },
          })),
        }),
    ...(view.permission === undefined
      ? {}
      : {
          permission: {
            preset: view.permission.preset,
            presets: view.permission.presets.map((preset) => ({
              key: preset.key,
              label: preset.label,
              description: preset.description,
            })),
            ...(view.permission.source === undefined ? {} : { source: view.permission.source }),
          },
        }),
    ...(view.planMode === undefined ? {} : { planMode: { enabled: view.planMode.enabled } }),
    // The goal strip's whole fact: a field dropped here is a strip that never renders,
    // because this copy is the only path from the host view to the page.
    ...(view.goal === undefined
      ? {}
      : {
          goal: {
            id: view.goal.id,
            revision: view.goal.revision,
            objective: view.goal.objective,
            phase: view.goal.phase,
            maxGoalRounds: view.goal.maxGoalRounds,
            roundsStarted: view.goal.roundsStarted,
            activation: view.goal.activation,
            ...(view.goal.blockedReason === undefined
              ? {}
              : {
                  blockedReason: {
                    code: view.goal.blockedReason.code,
                    message: view.goal.blockedReason.message,
                  },
                }),
          },
        }),
    ...(view.approval === undefined
      ? {}
      : {
          approval: {
            id: view.approval.id,
            toolName: view.approval.toolName,
            callId: view.approval.callId,
            summary: view.approval.summary,
            createdAt: view.approval.createdAt,
          },
        }),
    ...(view.planReview === undefined
      ? {}
      : {
          planReview: {
            id: view.planReview.id,
            markdown: view.planReview.markdown,
            status: view.planReview.status,
            ...(view.planReview.feedback === undefined
              ? {}
              : { feedback: view.planReview.feedback }),
          },
        }),
    ...(view.question === undefined
      ? {}
      : {
          question: {
            id: view.question.id,
            prompt: view.question.prompt,
            ...(view.question.header === undefined ? {} : { header: view.question.header }),
            ...(view.question.detail === undefined ? {} : { detail: view.question.detail }),
            options: view.question.options.map((option) => ({
              id: option.id,
              label: option.label,
              ...(option.description === undefined ? {} : { description: option.description }),
            })),
            multiple: view.question.multiple,
            ...(view.question.ownAnswer === undefined
              ? {}
              : { ownAnswer: view.question.ownAnswer }),
            ...(view.question.index === undefined ? {} : { index: view.question.index }),
            ...(view.question.total === undefined ? {} : { total: view.question.total }),
          },
        }),
  };
}
