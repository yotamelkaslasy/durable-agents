import { randomUUID } from "node:crypto";
import type { SubmissionId } from "@earendil-works/pi-durable";
import { type HostSettings, type PermissionPresetKey } from "@durable-agents/contracts";
import type { Goal } from "@durable-agents/host-goal";
import type { Jobs } from "@durable-agents/host-jobs";
import type { PlanMode } from "@durable-agents/host-plan";
import type { TerminalSessionService } from "@durable-agents/host-terminal";
import {
  readPermission,
  resetPresented,
  resetTodos,
  writePermission,
  writeWorkingDirectory,
  type ChildToolPolicies,
} from "@durable-agents/host-tools";
import {
  ancestorsOf,
  assertNever,
  headerOf,
  insideRoot,
  lastAssistantStopReason,
  lastCompletedEntry,
  readSubagentState,
  SubagentError,
  writeSubagentState,
  type ChildCreation,
  type ChildRunOutcome,
  type SubagentChild,
  type SubagentDefinitionSelection,
  type SubagentFacts,
  type SubagentHeaderFacts,
  type SubagentNoticeDraft,
  type SubagentPorts,
  type SubagentRow,
  type SubagentScope,
  type SubagentStorageFacts,
  type SubagentToolPolicy,
} from "@durable-agents/host-subagent";
import {
  boundRoot,
  conversationId,
  newSessionAgent,
  readSessionStatus,
  readTitle,
  requireConversation,
  toolNamesAllowedBy,
  writeOmitInstructionPolicy,
  writeSessionStatus,
  type HostConversationContext,
  type SessionLifecycle,
  type SessionModelCatalog,
  type SubmitResult,
} from "@durable-agents/host-session";
import {
  AgentDoc,
  LiveDoc,
  type Conversation,
  type ConversationId,
  type EntryId,
  type EntryRecord,
  type Harness,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

type Runtime = Awaited<ReturnType<typeof Harness.open>>;
type Context = Parameters<ExecutionEnv["exists"]>[1];

export interface SubagentPortsOptions {
  readonly harness: Runtime;
  readonly context: Context;
  readonly storage: SubagentStorageFacts;
  /**
   * The host's one session model catalog. A definition's declared model is resolved
   * against it at admission; this option never constructs a second catalog.
   */
  readonly catalog: SessionModelCatalog;
  readonly sessions: Pick<SessionLifecycle, "submit" | "abort" | "rename" | "delete">;
  readonly hostSettings: () => HostSettings;
  readonly presentation: {
    readonly readTranscript: (conversation: Conversation) => Promise<readonly EntryRecord[]>;
    refreshSession(id: ConversationId): void;
    refreshSessions(): void;
    /** Re-reads the child's idle status after its creation write (the list memo's push). */
    rememberStatus(id: ConversationId): Promise<void>;
  };
  readonly conversationContext: Pick<
    HostConversationContext,
    "admitNotice" | "ensureSessionContext"
  >;
  readonly plan: PlanMode;
  readonly goal: Goal;
  /** The one job registry: a child's jobs are disposed when its activation ends. */
  readonly jobs: Jobs;
  /** The one terminal service: a child's PTYs are disposed when its activation ends. */
  readonly terminals: Pick<TerminalSessionService, "disposeOwner">;
  readonly childExcludedTools: readonly ToolRegistration[];
  /**
   * The policy-derived tool removals the host composes. `createChild` normalizes the
   * parent's stored composition and offer filters over `composed`, intersects their
   * allowed names with the arm (`readOnly` or `orchestrator`), and removes every
   * composed registration the result does not allow.
   */
  readonly childToolPolicies: ChildToolPolicies;
  readonly hasLiveRun: (sessionId: string) => Promise<boolean>;
  readonly liveInputEntryIds: (conversation: Conversation) => Promise<readonly number[]>;
  readonly onChildCreated?: (publicSessionId: string, conversationId: string) => void;
  readonly onReport?: (error: unknown) => void;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One subagent-origin session with the parent link every listing row needs. */
function isSubagentChild(
  header: SubagentHeaderFacts,
): header is SubagentHeaderFacts & { readonly parentSession: string } {
  return header.origin === "subagent" && header.parentSession !== undefined;
}

/** The parent's provider/model, as the child inherits it. */
async function parentModel(
  parent: Conversation,
  context: Context,
): Promise<{ readonly providerId: string; readonly modelId: string }> {
  const agent = await parent.agent(context);
  const model = agent.model;
  if (model === undefined) {
    throw new SubagentError("the delegating session has no stored model", "CHILD_UNAVAILABLE");
  }
  return { providerId: model.provider, modelId: model.modelId };
}

/**
 * The child's effective provider/model. An absent declared model inherits the parent's
 * provider and model. A present declared model keeps the inherited provider and uses the
 * declared id, resolved against the host's current catalog before any child session
 * exists; an unknown id refuses admission and names the definition, the model and the
 * provider. The provider itself is never parsed from a definition.
 */
async function childModel(
  options: SubagentPortsOptions,
  parent: Conversation,
  definition: SubagentDefinitionSelection | undefined,
): Promise<{ readonly providerId: string; readonly modelId: string }> {
  const inherited = await parentModel(parent, options.context);
  const declared = definition?.model;
  if (declared === undefined) return inherited;
  if (options.catalog.model(inherited.providerId, declared) === undefined) {
    throw new SubagentError(
      `agent definition ${JSON.stringify(definition?.id)} declares model ${JSON.stringify(declared)}, ` +
        `which is not in the catalog of provider ${JSON.stringify(inherited.providerId)}; ` +
        "the dispatch was refused before a child session was created",
      "CHILD_UNAVAILABLE",
    );
  }
  return { providerId: inherited.providerId, modelId: declared };
}

/** The parent's effective permission preset (its document, else the host default). */
async function parentPreset(
  options: SubagentPortsOptions,
  parent: Conversation,
): Promise<PermissionPresetKey> {
  const stored = await readPermission(options.harness, parent.id, options.context);
  return stored?.preset ?? options.hostSettings().general.defaultPermission;
}

/**
 * Reset the documents a fork inherits from its parent so the child's authority and
 * working state are fresh: plan mode off, no goal, empty todos/presented, and the
 * child's own effective directory. A spawn writes only what it needs (the initial
 * documents already have those values).
 *
 * A fork copies `da.plan-mode` at its current value and `pi.agent` as of its seed
 * entry, so it first reconciles the child exactly as the open pass does: that primes
 * the plan projection from the child's own mode document and clears the one bounded
 * legacy residue an older host left in the inherited agent text (the retired
 * instruction and the stale plan-tool filter). The child's policy is then its own
 * document's, in this process, with no open-time repair.
 */
async function resetForkedDocuments(
  options: SubagentPortsOptions,
  child: Conversation,
  cwd: string,
): Promise<void> {
  await options.plan.reconcile(child, options.context);
  const planView = await options.plan.view(child.id, options.context);
  if (planView.enabled) {
    await options.plan.setMode(child, false, options.context);
  }
  const goalView = await options.goal.view(child.id, options.context);
  if (goalView !== undefined) {
    await options.goal.clear(
      child.id,
      { id: goalView.id, revision: goalView.revision },
      options.context,
    );
  }
  await resetTodos(options.harness, child.id, options.context);
  await resetPresented(options.harness, child.id, options.context);
  await writeWorkingDirectory(options.harness, child.id, cwd, options.context);
}

/** The notice delivery the subagent manager, A5 and send_message share. */
async function deliverNotice(
  options: SubagentPortsOptions,
  draft: SubagentNoticeDraft,
): Promise<{ readonly submissionId: string }> {
  const numeric = options.storage.conversationIdFor(draft.targetSessionId);
  if (numeric === undefined) {
    throw new SubagentError(
      `target session ${draft.targetSessionId} is unknown`,
      "CHILD_UNAVAILABLE",
    );
  }
  const conversation = await requireConversation(options.harness, options.context, numeric);
  if (await options.hasLiveRun(draft.targetSessionId)) {
    const notice = {
      source: draft.source,
      producer: draft.producer,
      text: draft.text,
      form: draft.form,
      data: draft.data,
    };
    // A boundary may place an older queued notice after this compose; recompose once
    // against the new surface, then fall through to a new turn when the owner went idle.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const admitted = await options.conversationContext.admitNotice(
        conversation,
        notice,
        `notice:${draft.requestId}`,
      );
      if (admitted !== undefined) {
        options.presentation.refreshSession(conversation.id);
        return { submissionId: admitted.submissionId };
      }
      if (!(await options.hasLiveRun(draft.targetSessionId))) break;
    }
  }
  await options.conversationContext.ensureSessionContext(conversation);
  const submission = await conversation.submit(
    {
      type: "input",
      content: draft.text,
      entry: {
        kind: draft.entryKind,
        data: {
          source: draft.source,
          producer: draft.producer,
          form: draft.form,
          timestamp: Date.now(),
          ...draft.data,
        },
      },
      whenBusy: "followUp",
      requestId: draft.requestId,
    },
    options.context,
  );
  options.presentation.refreshSession(conversation.id);
  return { submissionId: String(submission.id) };
}

/** The names a removal set leaves allowed over the composed registrations. */
function allowedByRemovals(
  composed: readonly ToolRegistration[],
  removals: readonly ToolRegistration[],
): ReadonlySet<string> {
  const removed = new Set(removals.map((tool) => tool.name));
  return new Set(composed.map((tool) => tool.name).filter((name) => !removed.has(name)));
}

/** The names both sets allow. */
function intersect(left: ReadonlySet<string>, right: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...left].filter((name) => right.has(name)));
}

/**
 * The names one policy arm offers before the standing child exclusions. `read-only` and
 * `orchestrator` are the parent's filter intersected with the arm's allowed set, so no
 * child holds a tool its parent lacked; `inherit` is the parent's filter unchanged.
 */
function armAllowedNames(
  policy: SubagentToolPolicy,
  parentAllowed: ReadonlySet<string>,
  readOnlyAllowed: ReadonlySet<string>,
  orchestratorAllowed: ReadonlySet<string>,
): ReadonlySet<string> {
  switch (policy) {
    case "inherit":
      return parentAllowed;
    case "read-only":
      return intersect(parentAllowed, readOnlyAllowed);
    case "orchestrator":
      return intersect(parentAllowed, orchestratorAllowed);
    default:
      return assertNever(policy, "subagent tool policy");
  }
}

/** Build the one host composition the subagent manager needs. */
export function createSubagentPorts(options: SubagentPortsOptions): SubagentPorts {
  const report = (error: unknown): void => {
    options.onReport?.(error);
  };

  /** The child's last committed assistant stop reason, for the terminal notice line. */
  const stopReasonOf = async (child: SubagentChild): Promise<string | undefined> => {
    const conversation = await options.harness.conversation(
      conversationId(child.conversationId),
      options.context,
    );
    if (conversation === undefined) return undefined;
    return lastAssistantStopReason(await options.presentation.readTranscript(conversation));
  };

  return {
    async createChild(input: ChildCreation): Promise<SubagentChild> {
      const parent = await requireConversation(
        options.harness,
        options.context,
        input.parentConversationId,
      );
      const model = await childModel(options, parent, input.definition);
      const preset = await parentPreset(options, parent);
      const root = await boundRoot(options.harness, parent.id, options.context);
      const cwd = input.cwd ?? root ?? process.cwd();
      if (root !== undefined && !insideRoot(root, cwd)) {
        throw new SubagentError(
          `child cwd ${JSON.stringify(cwd)} is outside the delegating session's root ${JSON.stringify(root)}`,
          "CHILD_UNAVAILABLE",
        );
      }
      // Every new child's composition is bounded by both current-parent stored filters,
      // then its existing arm and standing exclusions. A delegated fork uses this same
      // current-parent boundary, replacing the historical seed's composition filter while
      // leaving copied direct-offer state separate; no historical ceiling is added.
      const policy = input.toolPolicy ?? "inherit";
      const parentAgent = await options.harness.snapshot(AgentDoc, parent.id, options.context);
      const composedNames = options.childToolPolicies.composed.map((tool) => tool.name);
      const parentAllowed = intersect(
        toolNamesAllowedBy(parentAgent?.tools, composedNames),
        toolNamesAllowedBy(parentAgent?.modelTools, composedNames),
      );
      const armAllowed = armAllowedNames(
        policy,
        parentAllowed,
        allowedByRemovals(options.childToolPolicies.composed, options.childToolPolicies.readOnly),
        allowedByRemovals(
          options.childToolPolicies.composed,
          options.childToolPolicies.orchestrator,
        ),
      );
      const excludedNames = new Set(options.childExcludedTools.map((tool) => tool.name));
      const childAllowed = new Set([...armAllowed].filter((name) => !excludedNames.has(name)));
      if (childAllowed.size === 0) {
        throw new SubagentError(
          `the ${policy} child tool policy allows no tool: the combined parent filters allow ` +
            `${JSON.stringify([...parentAllowed].sort())}, the ${policy} arm allows ` +
            `${JSON.stringify([...armAllowed].sort())}, and the child exclusions remove ` +
            `${JSON.stringify([...excludedNames].sort())}`,
          "CHILD_UNAVAILABLE",
        );
      }
      const removeTools = options.childToolPolicies.composed.filter(
        (tool, index, all) =>
          all.findIndex((candidate) => candidate.name === tool.name) === index &&
          !childAllowed.has(tool.name),
      );
      // pi-durable copies the owner conversation's `pi.agent` into a task-owned child
      // before this creation change applies (harness `createAgent`). The rule is keyed by
      // the creation kind, not the provider: a definition child is a read-only reviewer and
      // records the host default `off`, so its change replaces the copied key; a generic
      // child continues the delegating session's work and records no level at all (`null`),
      // so the copied level survives.
      const agent = newSessionAgent({
        providerId: model.providerId,
        modelId: model.modelId,
        cwd,
        ...(input.instructions === undefined ? {} : { instructions: input.instructions }),
        thinkingLevel: input.definition === undefined ? null : "off",
        removeTools,
      });
      const created =
        input.provider === "fork" && input.seedAt !== undefined
          ? await parent.fork(
              input.seedAt,
              { ownership: { kind: "task", taskId: input.ownerTaskId }, agent },
              options.context,
            )
          : await options.harness.createConversation(
              { ownership: { kind: "task", taskId: input.ownerTaskId }, agent },
              options.context,
            );
      const childSessionId = options.storage.sessionIdFor(created.id);
      if (childSessionId === undefined) {
        throw new SubagentError(
          `no public session id for the child conversation ${String(created.id)}`,
          "CHILD_UNAVAILABLE",
        );
      }
      let creationWrite = "session status";
      try {
        await writeSessionStatus(options.harness, created.id, "idle", options.context);
        // The child inherits the parent's status document on a fork, so the memo must be
        // re-read here: a row filled during creation would otherwise keep the parent's
        // running/completed state (and its unread reminder) for a child that never ran.
        creationWrite = "status presentation";
        await options.presentation.rememberStatus(created.id);
        creationWrite = "permission";
        await writePermission(options.harness, created.id, preset, options.context);
        creationWrite = "title";
        await options.sessions.rename(String(created.id), input.label);
        if (input.provider === "fork") {
          creationWrite = "fork reset";
          await resetForkedDocuments(options, created, cwd);
        }
        if (input.omitInstructions === true) {
          creationWrite = "da.instruction-policy";
          await writeOmitInstructionPolicy(options.harness, created.id, options.context);
        }
        creationWrite = "subagent descriptor";
        await writeSubagentState(
          options.harness,
          created.id,
          {
            provider: input.provider,
            label: input.label,
            name: input.name,
            parentSession: input.parentSessionId,
            depth: input.depth,
          },
          options.context,
        );
      } catch (error) {
        try {
          // delete takes the public UUID, not the internal numeric conversation id.
          // Abort only cancels a run and leaves an idle, discoverable child behind.
          await options.sessions.delete(childSessionId);
        } catch (cleanupError) {
          throw new SubagentError(
            `could not finish creating child session ${childSessionId}: ${creationWrite} failed: ` +
              `${messageOf(error)}; cleanup failed: ${messageOf(cleanupError)}; ` +
              `orphaned child session id: ${childSessionId}`,
            "CHILD_UNAVAILABLE",
          );
        }
        throw new SubagentError(
          `could not finish creating child session ${childSessionId}: ${creationWrite} failed: ${messageOf(error)}`,
          "CHILD_UNAVAILABLE",
        );
      }
      options.onChildCreated?.(childSessionId, String(created.id));
      options.presentation.refreshSessions();
      return { sessionId: childSessionId, conversationId: String(created.id) };
    },

    async startChild(child: SubagentChild, prompt: string): Promise<ChildRunOutcome> {
      try {
        const result: SubmitResult = await options.sessions.submit(
          child.conversationId,
          prompt,
          `subagent-${randomUUID()}`,
        );
        // A child that hit its output cap ends with an assistant stopReason of
        // "length"; Upstream names that ending in the settlement instead of reporting a
        // plain completion (the manager maps the recognized reason).
        const stopReason =
          result.status === "queued" ? undefined : await stopReasonOf(child).catch(() => undefined);
        if (stopReason === "length") {
          return {
            answer: result.status === "done" ? (result.answerText ?? "") : "",
            status: result.status === "done" ? "done" : "unanswered",
            reason: "max-tokens",
          };
        }
        if (result.status === "done") return { answer: result.answerText ?? "", status: "done" };
        if (result.status === "queued") {
          return {
            answer: "",
            status: "queued",
            ...(result.reason === undefined ? {} : { reason: result.reason }),
          };
        }
        return {
          answer: "",
          status: "unanswered",
          ...(result.reason === undefined ? {} : { reason: result.reason }),
        };
      } catch (error) {
        const status = await readSessionStatus(
          options.harness,
          conversationId(child.conversationId),
          options.context,
        ).catch(() => undefined);
        if (status?.status === "aborted") {
          return { answer: "", status: "unanswered", reason: "aborted", aborted: true };
        }
        report(error);
        return { answer: "", status: "unanswered", reason: messageOf(error) };
      }
    },

    async awaitIdle(child: SubagentChild): Promise<void> {
      const conversation = await requireConversation(
        options.harness,
        options.context,
        child.conversationId,
      );
      await conversation.waitForIdle(options.context);
      // The child's run has ended, so nothing will read its background jobs again: this is
      // the local owner-disposal point (upstream disposes an Agent's jobs with the agent). A
      // disposal failure is reported and never fails the activation's settlement.
      try {
        await options.jobs.disposeSession(child.conversationId);
      } catch (error) {
        report(error);
      }
      // The activation's terminals are its own execution scope as well: an open PTY would
      // outlive the child that owns it. Same key and the same contained rule.
      try {
        await options.terminals.disposeOwner(child.conversationId);
      } catch (error) {
        report(error);
      }
    },

    async abortChild(child: SubagentChild, reason?: string): Promise<void> {
      try {
        await options.sessions.abort(child.conversationId);
      } catch (error) {
        report(error);
        throw error;
      }
      void reason;
    },

    deliverNotice: (draft) => deliverNotice(options, draft),

    async steerState(input): Promise<"consumed" | "missed"> {
      const numeric = options.storage.conversationIdFor(input.targetSessionId);
      if (numeric === undefined) return "missed";
      const conversation = await requireConversation(options.harness, options.context, numeric);
      // The port speaks the receipt's decimal string; the harness keys submissions by
      // their numeric branded id.
      const submissionId = Number(input.submissionId);
      if (!Number.isSafeInteger(submissionId) || submissionId < 0) return "missed";
      const submission = await options.harness.submission(
        submissionId as SubmissionId,
        options.context,
      );
      if (submission === undefined) return "missed";
      const record = await submission.status(options.context);
      const entry = "entry" in record ? record.entry : undefined;
      // A queued write never reached the transcript; a placed write is read only when an
      // assistant entry follows it. The scan is forward from the message's own entry, so
      // an earlier turn cannot count as the read.
      if (entry === undefined) return "missed";
      const page = await conversation.entries(
        { order: "ascending", minEntryId: entry },
        200,
        undefined,
        options.context,
      );
      return page.items.some((item) => item.kind === "pi.assistant") ? "consumed" : "missed";
    },

    async facts(sessionId: string): Promise<SubagentFacts | undefined> {
      const header = headerOf(options.storage, sessionId);
      if (header === undefined) return undefined;
      const title = await readTitle(
        options.harness,
        conversationId(header.conversation),
        options.context,
      ).catch(() => undefined);
      const descriptor = await readSubagentState(
        options.harness,
        conversationId(header.conversation),
        options.context,
      ).catch(() => undefined);
      return {
        sessionId: header.id,
        ...(header.parentSession === undefined ? {} : { parentId: header.parentSession }),
        delegationDepth: header.delegationDepth ?? 0,
        ...(title === undefined ? {} : { title }),
        ...(descriptor?.name === undefined ? {} : { name: descriptor.name }),
        running: await options.hasLiveRun(sessionId),
      };
    },

    async sessionIdOf(conversationIdValue: string): Promise<string | undefined> {
      return options.storage.sessionIdFor(conversationIdValue);
    },

    async rootOf(sessionId: string): Promise<string> {
      const chain = ancestorsOf(options.storage, sessionId);
      return chain.at(-1)?.id ?? sessionId;
    },

    async forkSeedAt(parentSessionId: string): Promise<EntryId | undefined> {
      const numeric = options.storage.conversationIdFor(parentSessionId);
      if (numeric === undefined) return undefined;
      const parent = await options.harness.conversation(conversationId(numeric), options.context);
      if (parent === undefined) return undefined;
      const entries = await options.presentation.readTranscript(parent);
      const live = await options.liveInputEntryIds(parent);
      return lastCompletedEntry(entries, live);
    },

    async interruptRun(sessionId: string): Promise<"requested" | "not-running"> {
      const numeric = options.storage.conversationIdFor(sessionId);
      if (numeric === undefined) return "not-running";
      const conversation = await options.harness.conversation(
        conversationId(numeric),
        options.context,
      );
      if (conversation === undefined) return "not-running";
      const live = await options.harness.snapshot(LiveDoc, conversation.id, options.context);
      const taskId = live?.run?.taskId;
      if (taskId === undefined) return "not-running";
      const outcome = await options.harness.abortTask(taskId, options.context);
      return outcome === "marked" ? "requested" : "not-running";
    },

    async listRows(input: {
      readonly callerSessionId: string;
      readonly scope: SubagentScope;
    }): Promise<readonly SubagentRow[]> {
      const headers = options.storage.sessionHeaders().filter(isSubagentChild);
      // Read every listed child's title and descriptor once: the path needs the ancestor
      // names too, not only the row's own. A descriptor that is absent or throws is a
      // row-level diagnostic, not a silent fallback.
      const details = new Map<
        string,
        {
          readonly title?: string;
          readonly name?: string;
          readonly provider?: "spawn" | "fork";
          readonly descriptorError?: string;
        }
      >();
      await Promise.all(
        headers.map(async (header) => {
          const title = await readTitle(
            options.harness,
            conversationId(header.conversation),
            options.context,
          ).catch(() => undefined);
          let descriptorError: string | undefined;
          let descriptor: Awaited<ReturnType<typeof readSubagentState>> = undefined;
          try {
            descriptor = await readSubagentState(
              options.harness,
              conversationId(header.conversation),
              options.context,
            );
            if (descriptor === undefined) descriptorError = "the subagent descriptor is missing";
          } catch (error) {
            descriptorError = `the subagent descriptor could not be read: ${messageOf(error)}`;
          }
          details.set(header.id, {
            ...(title === undefined ? {} : { title }),
            ...(descriptor?.name === undefined ? {} : { name: descriptor.name }),
            ...(descriptor === undefined ? {} : { provider: descriptor.provider }),
            ...(descriptorError === undefined ? {} : { descriptorError }),
          });
        }),
      );
      const parentById = new Map(headers.map((header) => [header.id, header.parentSession]));
      const nameById = new Map(
        headers.map((header) => [header.id, details.get(header.id)?.name ?? header.id]),
      );
      /** The root-relative path, stopping at the first non-subagent ancestor. */
      const pathOf = (sessionId: string): string => {
        const segments: string[] = [];
        const seen = new Set<string>();
        let current: string | undefined = sessionId;
        while (current !== undefined) {
          // A corrupt lineage is not a path; the id is the stable fallback.
          if (seen.has(current)) return sessionId;
          seen.add(current);
          segments.unshift(nameById.get(current) ?? current);
          current = parentById.get(current);
        }
        return segments.join("/");
      };
      // A duplicate sibling name makes every colliding path ambiguous; report the rows
      // as corrupt rather than letting one silently win.
      const namesByParent = new Map<string, Map<string, string[]>>();
      for (const header of headers) {
        const name = details.get(header.id)?.name;
        if (name === undefined) continue;
        const names = namesByParent.get(header.parentSession) ?? new Map<string, string[]>();
        const ids = names.get(name) ?? [];
        ids.push(header.id);
        names.set(name, ids);
        namesByParent.set(header.parentSession, names);
      }
      const duplicateNameIds = new Set<string>();
      for (const names of namesByParent.values()) {
        for (const ids of names.values()) {
          if (ids.length < 2) continue;
          for (const id of ids) duplicateNameIds.add(id);
        }
      }
      /** Whether the parent chain reaches a root or breaks on a missing/cyclic parent. */
      const lineageIsCorrupt = (sessionId: string): boolean => {
        const seen = new Set<string>();
        let current = headerOf(options.storage, sessionId);
        while (current !== undefined) {
          if (seen.has(current.id)) return true;
          seen.add(current.id);
          if (current.parentSession === undefined) return false;
          current = headerOf(options.storage, current.parentSession);
          if (current === undefined) return true;
        }
        return true;
      };
      const rows: SubagentRow[] = [];
      for (const header of headers) {
        const parentSessionId = header.parentSession;
        if (input.scope === "children") {
          if (parentSessionId !== input.callerSessionId) continue;
        } else {
          const chain = ancestorsOf(options.storage, header.id);
          if (!chain.some((ancestor) => ancestor.id === input.callerSessionId)) continue;
        }
        const detail = details.get(header.id);
        const title = detail?.title;
        const corruptLineage = lineageIsCorrupt(header.id);
        const diagnostic = corruptLineage
          ? { status: "corrupt" as const, detail: "the parent lineage is missing or cyclic" }
          : duplicateNameIds.has(header.id)
            ? { status: "corrupt" as const, detail: "the sibling name is duplicated" }
            : detail?.descriptorError === undefined
              ? undefined
              : { status: "unavailable" as const, detail: detail.descriptorError };
        rows.push({
          id: header.id,
          name: detail?.name ?? header.id,
          path: pathOf(header.id),
          label: title === undefined || title.trim().length === 0 ? header.id : title,
          parentSessionId,
          depth: header.delegationDepth ?? 0,
          ...(diagnostic === undefined
            ? {
                status: (await options.hasLiveRun(header.id))
                  ? ("running" as const)
                  : ("inactive" as const),
              }
            : diagnostic),
          mode: detail?.provider ?? "unknown",
        });
      }
      return rows;
    },

    maxDepth: () => options.hostSettings().subagent.maxDepth,
    maxActiveSubagents: () => options.hostSettings().subagent.maxActiveSubagents,
  };
}
