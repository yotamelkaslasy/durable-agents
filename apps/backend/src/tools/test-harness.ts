import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyJson } from "@earendil-works/chord/json";
import { BACKGROUND_CONTEXT, withCancel } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import type { AssistantMessage, FauxContentBlock } from "@earendil-works/pi-ai";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import {
  createRegistry,
  defineExtension,
  wrapTool,
  Harness,
  MemoryStorage,
  type ConversationId,
  type JsonObject,
  type Storage,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { createCodingTools } from "@earendil-works/pi-durable/tools";
import type { HostSettings, SandboxMode } from "@durable-agents/contracts";
import type { InteractionBroker } from "@durable-agents/host-interaction";
import type { SandboxExecutionPolicy, SandboxProvider } from "@durable-agents/host-sandbox";
import { PlanModeProvider } from "@durable-agents/host-plan";
import { JobRegistry, jobViews } from "@durable-agents/host-jobs";
import { confinedEnv } from "@durable-agents/host-workspace";
import type { LspService } from "@durable-agents/host-lsp";
import type { Skills } from "@durable-agents/host-skills";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import {
  createHostTools,
  type HostReloadPort,
  type HostToolsOptions,
  type LoopHygiene,
  type RepeatCall,
} from "@durable-agents/host-tools";
import {
  createMockModels,
  MOCK_MODEL_ID,
  MOCK_PROVIDER_ID,
  type MockModelsOptions,
} from "../testing/mock-models.js";
import { waitForDecision } from "../decision-wait.js";

/**
 * A real `Harness` over memory storage and the scripted local provider, with the
 * host tool surface installed beside the coding tools. No JSONL, no key, no network.
 */

export interface ToolHarnessOptions {
  readonly reply: NonNullable<MockModelsOptions["reply"]>;
  /** The bound directory. Tests pass a temp directory. */
  readonly workspace?: string;
  /** Override persistence to exercise a refused commit at the real storage boundary. */
  readonly storage?: Storage;
  readonly onDirectoryChanged?: HostToolsOptions["onDirectoryChanged"];
  readonly onReport?: HostToolsOptions["onReport"];
  /** Observe a terminal execute result before persistence; parked controls are not completions. */
  readonly onToolExecuted?: (
    name: string,
    result: Awaited<ReturnType<ToolRegistration["execute"]>>,
  ) => void;
  /**
   * The input modalities the scripted model declares. Omitted: pi-ai's faux default of text and
   * image. A route-capability test passes `["text"]` to make the real harness's catalog report a
   * text-only model, matching what a text-only route declares.
   */
  readonly modelInput?: readonly ("text" | "image")[];
  /** Overrides the artifact root, for the failed-spill case. */
  readonly artifactDir?: string;
  /** Token estimator override for exercising the installed result boundary. */
  readonly estimateTokens?: (text: string) => number;
  /**
   * The host's live settings reader. Supplied, the surface's settings-aware wraps
   * (the shell limits and the installed tool-result boundary) resolve from it; a
   * test can therefore change one value between calls. Omitted: those wraps keep
   * the defaults they have without a reader.
   */
  readonly hostSettings?: () => HostSettings;
  /** A short foreground wait so a promotion test does not wait the 30 s default. */
  readonly foregroundWaitMs?: number;
  /** The host's waiting-decision broker, so the gate and interrupt tools are installed. */
  readonly decisions?: InteractionBroker;
  /** The skill capability, so the catalog section and the `skill` tool are installed. */
  readonly skills?: Skills;
  /** The LSP capability, so the `lsp` tool is installed over its registered providers. */
  readonly lsp?: LspService;
  /**
   * The selfdev reload seam, so the `reload_host` tool and its `afterTools` restart
   * hook are installed. These suites pass a fake: no process restarts.
   */
  readonly reload?: HostReloadPort;
  /**
   * The loop check's firing hook: the suite admits the reminder through its own
   * `HostConversationContext`, so the detector and the reset port share one instance.
   */
  readonly onRepeatCall?: (repeat: RepeatCall) => void | Promise<void>;
  /** Reports a throwing or rejecting `onRepeatCall`; never fails the tool. */
  readonly onRepeatCallError?: (error: unknown, repeat: RepeatCall) => void;
  /**
   * The sandbox seam, so a tool-level suite drives the sandbox wraps and a confined
   * environment. Omitted: no sandbox extension is installed and the environment is the
   * path-confined jail only (the pre-B5 surface every existing suite expects).
   */
  readonly sandbox?: {
    /** The provider the harness's confined environment wraps commands through. */
    readonly provider: SandboxProvider;
    /** The standing mode the environment's policy and the tool surface resolve. */
    readonly defaultMode: () => SandboxMode;
    /** The standing extra writable roots, read where the policy is built. */
    readonly additionalWritableRoots?: () => readonly string[];
  };
}

export interface ToolHarness {
  readonly harness: Awaited<ReturnType<typeof Harness.open>>;
  readonly conversationId: ConversationId;
  readonly artifactDir: string;
  /**
   * The plan-mode provider bound to this harness, so a test can drive its open-time
   * reconcile directly over a constructed half-state instead of a crashed store.
   */
  readonly plan: PlanModeProvider;
  /** The one loop detector the surface installed; the suite's reset port reads it. */
  readonly loopHygiene: LoopHygiene;
  /** Submit one input and wait for its run to settle. */
  run(text: string, requestId: string): Promise<void>;
  /** Abort the conversation's active run and await its settlement. */
  abort(): Promise<void>;
  /** Inspect the actual composition, rather than a hand-kept tool-name fixture. */
  toolSurface(): {
    readonly installed: readonly string[];
    readonly childExcluded: readonly string[];
  };
  /** Every committed tool result, in order. */
  toolResults(): Promise<readonly ToolResultMessage[]>;
  /** The document kinds the conversation view actually mounts. */
  mountedDocKinds(): Promise<readonly string[]>;
  /**
   * The surface's own job roster, read straight from its `job_list` implementation.
   * A poll helper for tests: it starts no model turn and consumes nothing. The rows
   * are the model-facing projection, so they carry no origin or exit code.
   */
  jobRows(): Promise<readonly Record<string, unknown>[]>;
  /**
   * The session's wire roster (`HostTools.jobs`), the same `JobView[]` the page is
   * sent. A poll helper for tests; it reads the registry and consumes nothing.
   */
  jobViews(): Promise<readonly Record<string, unknown>[]>;
  close(): Promise<void>;
}

/**
 * Refuses directory persistence with a known no-write outcome. Pi still fails its
 * session on this storage refusal; an execute observer can witness the tool's mapped
 * error, but the failed session cannot persist that tool result for the model.
 */
export class FailingDirectoryCommitStorage extends MemoryStorage {
  #failure: Error | undefined;
  #directoryWriteCount = 0;

  /** Directory document creations actually acknowledged durable by the underlying store. */
  get directoryWriteCount(): number {
    return this.#directoryWriteCount;
  }

  failNextDirectoryCommit(message = "injected da.working-directory commit refusal"): void {
    this.#failure = new Error(message);
  }

  override async commit(...args: Parameters<Storage["commit"]>): ReturnType<Storage["commit"]> {
    const [batches, receive, context] = args;
    const failure = this.#failure;
    const index =
      failure === undefined
        ? -1
        : batches.findIndex((batch) =>
            batch.some(
              (write) =>
                write.type === "document.create" && write.record.kind === "da.working-directory",
            ),
          );
    const received: typeof receive = (batchIndex, seq) => {
      this.#directoryWriteCount +=
        batches[batchIndex]?.filter(
          (write) =>
            write.type === "document.create" && write.record.kind === "da.working-directory",
        ).length ?? 0;
      receive(batchIndex, seq);
    };
    if (index < 0) return super.commit(batches, received, context);
    this.#failure = undefined;
    if (index > 0) {
      const prefix = await super.commit(batches.slice(0, index), received, context);
      if (prefix.stored !== index) return prefix;
    }
    return { kind: "refused", stored: index, refused: failure };
  }
}

/**
 * Dispatch every read to the real git, but create the checkout then block its add
 * until the test aborts the actual tool call. The returned disposer restores PATH.
 */
export async function blockWorktreeAdd(): Promise<{
  readonly realGit: string;
  waitStarted(): Promise<void>;
  restore(): void;
}> {
  const bin = await tempDir("da-block-git-");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const marker = join(bin, "started");
  const executable = join(bin, "git");
  await writeFile(
    executable,
    `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const result = spawnSync(${JSON.stringify(realGit)}, args, { stdio: "inherit" });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (args.includes("worktree") && args[args.indexOf("worktree") + 1] === "add") {
  writeFileSync(${JSON.stringify(marker)}, "started");
  setInterval(() => {}, 1000);
}
`,
    "utf8",
  );
  await chmod(executable, 0o755);
  const previousPath = process.env["PATH"];
  process.env["PATH"] = `${bin}:${previousPath ?? ""}`;
  return {
    realGit,
    async waitStarted() {
      await waitUntil(async () => {
        try {
          await stat(marker);
          return true;
        } catch {
          return false;
        }
      }, 10_000);
    },
    restore() {
      if (previousPath === undefined) delete process.env["PATH"];
      else process.env["PATH"] = previousPath;
    },
  };
}

const temporaryDirs: string[] = [];

export async function tempDir(prefix = "da-tools-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryDirs.push(dir);
  return dir;
}

export async function cleanupTempDirs(): Promise<void> {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
}

/**
 * Poll `predicate` until it holds, bounded by `deadlineMs`: the wait a detached
 * command needs, without a fixed sleep that a loaded machine would undercut.
 */
export async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  deadlineMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`condition not met within ${deadlineMs}ms`);
}

/** One text block's text, or all text blocks joined. */
export function textOf(message: ToolResultMessage): string {
  return message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
}

export function detailsOf(message: ToolResultMessage): unknown {
  return message.details;
}

/** One scripted turn: a plain reply, or a function producing it when the model asks. */
export type ScriptedStep =
  | string
  | readonly FauxContentBlock[]
  | AssistantMessage
  | (() => string | readonly FauxContentBlock[] | AssistantMessage);

/**
 * A reply function that plays the given turns in order and then stops with a
 * plain answer. The mock provider calls it once per model request. A step may be
 * a function, evaluated when the model asks, so a test that learns a job id at
 * runtime scripts the follow-up turn with it.
 */
export function scripted(steps: readonly ScriptedStep[]): NonNullable<MockModelsOptions["reply"]> {
  const queue = [...steps];
  return () => {
    const next = queue.shift() ?? "done";
    return typeof next === "function" ? next() : next;
  };
}

/** Reply script helpers, so a test reads as the turns it scripts. */
export function toolTurn(
  name: string,
  args: JsonObject,
  id: string,
): ReturnType<typeof fauxAssistantMessage> {
  return fauxAssistantMessage([fauxToolCall(name, args, { id })], { stopReason: "toolUse" });
}

export async function openToolHarness(options: ToolHarnessOptions): Promise<ToolHarness> {
  const artifactDir = options.artifactDir ?? (await tempDir("da-artifacts-"));
  const registry = createRegistry();
  registry.install(createCodingTools());
  const jobs = new JobRegistry();
  const plan = new PlanModeProvider();
  const toolSurface = createHostTools({
    artifactDir,
    ...(options.estimateTokens === undefined ? {} : { estimateTokens: options.estimateTokens }),
    ...(options.hostSettings === undefined ? {} : { hostSettings: options.hostSettings }),
    jobs,
    plan,
    // The same registry shape the host installs; createHostTools registers its tool-guidance
    // sections into it, and no tests here drive the prompt carrier.
    prompt: createPromptRegistry(),
    // The app owns the Chord helpers: the harness passes the same ones the host does.
    copyJson,
    hold: () => withCancel(BACKGROUND_CONTEXT),
    waitForDecision,
    ...(options.foregroundWaitMs === undefined
      ? {}
      : { foregroundWaitMs: options.foregroundWaitMs }),
    ...(options.decisions === undefined ? {} : { decisions: options.decisions }),
    ...(options.skills === undefined ? {} : { skills: options.skills }),
    ...(options.lsp === undefined ? {} : { lsp: options.lsp }),
    ...(options.reload === undefined ? {} : { reload: options.reload }),
    ...(options.onDirectoryChanged === undefined
      ? {}
      : { onDirectoryChanged: options.onDirectoryChanged }),
    ...(options.onReport === undefined ? {} : { onReport: options.onReport }),
    ...(options.onRepeatCall === undefined ? {} : { onRepeatCall: options.onRepeatCall }),
    ...(options.onRepeatCallError === undefined
      ? {}
      : { onRepeatCallError: options.onRepeatCallError }),
    ...(options.sandbox === undefined
      ? {}
      : {
          sandbox: {
            defaultMode: options.sandbox.defaultMode,
            additionalWritableRoots: options.sandbox.additionalWritableRoots ?? (() => []),
          },
        }),
  });
  for (const extension of toolSurface.extensions) registry.install(extension);
  const observe = options.onToolExecuted;
  if (observe !== undefined) {
    registry.install(
      defineExtension({
        name: "test-execute-observer",
        wraps: toolSurface.extensions
          .flatMap((extension) => extension.tools ?? [])
          .map((tool) =>
            wrapTool(tool, (target) => ({
              ...target,
              async execute(args, api, context) {
                const result = await target.execute(args, api, context);
                if (result.kind !== undefined) return result;
                observe(target.name, result);
                return result;
              },
            })),
          ),
      }),
    );
  }
  const sandbox = options.sandbox;
  const mock = createMockModels({
    reply: options.reply,
    ...(options.modelInput === undefined ? {} : { input: options.modelInput }),
  });
  const harness = await Harness.open(
    options.storage ?? new MemoryStorage(),
    {
      models: mock.models,
      registry,
      env: (target) => {
        const cwd = target.cwd ?? process.cwd();
        if (sandbox === undefined) return confinedEnv(cwd);
        const policy: SandboxExecutionPolicy = {
          mode: sandbox.defaultMode(),
          workspaceRoot: cwd,
          additionalWritableRoots: sandbox.additionalWritableRoots?.() ?? [],
        };
        return confinedEnv(cwd, { sandbox: { provider: sandbox.provider, policy } });
      },
    },
    BACKGROUND_CONTEXT,
  );
  // The host binds its provider right after opening; the test harness does the same so
  // a test that reads the plan view through this surface is not an unbound provider.
  plan.bind(harness);
  harness.resume();
  const conversation = await harness.root(BACKGROUND_CONTEXT, {
    agent: {
      model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID },
      ...(options.workspace === undefined ? {} : { cwd: options.workspace }),
    },
  });
  const jobList = toolSurface.extensions
    .flatMap((extension) => extension.tools ?? [])
    .find((tool) => tool.name === "job_list");
  return {
    harness,
    conversationId: conversation.id,
    artifactDir,
    plan,
    loopHygiene: toolSurface.loopHygiene,
    async run(text, requestId) {
      const submission = await conversation.submit(
        { type: "input", content: text, requestId },
        BACKGROUND_CONTEXT,
      );
      await submission.wait(BACKGROUND_CONTEXT);
    },
    async abort() {
      await conversation.abort(BACKGROUND_CONTEXT);
    },
    toolSurface() {
      return {
        installed: toolSurface.extensions.flatMap((extension) =>
          (extension.tools ?? []).map((tool) => tool.name),
        ),
        childExcluded: toolSurface.childExcludedTools.map((tool) => tool.name),
      };
    },
    async mountedDocKinds() {
      // The structural view is a watch in 1.5.0; a read-only one is stopped at once.
      const watch = await conversation.watch(BACKGROUND_CONTEXT);
      try {
        return Object.keys(watch.value.docs);
      } finally {
        await watch.stop();
      }
    },
    async toolResults() {
      // The active transcript: the entries the model sees, not a window over the log.
      const active = await conversation.context(BACKGROUND_CONTEXT);
      return active.entries
        .filter((entry) => entry.kind === "pi.tool-result")
        .flatMap((entry) => entry.model ?? [])
        .filter((message): message is ToolResultMessage => message.role === "toolResult");
    },
    async jobRows() {
      if (jobList === undefined) throw new Error("the tool surface installs no job_list");
      const result = await jobList.execute(
        {},
        {
          conversationId: conversation.id,
          callId: "test-job-rows",
        } as unknown as ToolExecutionApi,
        BACKGROUND_CONTEXT,
      );
      const listed = (result.details as { jobs?: unknown } | undefined)?.jobs;
      return Array.isArray(listed) ? (listed as Record<string, unknown>[]) : [];
    },
    async jobViews() {
      // SAFETY: the harness reports roster rows as plain records so a test can
      // index wire fields without depending on the view type. jobViews returns
      // that same object.
      return jobViews(jobs, String(conversation.id)) as unknown as Record<string, unknown>[];
    },
    async close() {
      // The surface owns the background commands; stopping them first lets any
      // running tool code return instead of the harness waiting on a live command.
      await toolSurface.close();
      await harness.close(BACKGROUND_CONTEXT);
    },
  };
}
