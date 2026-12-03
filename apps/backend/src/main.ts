import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { CHORD_PORT, type HostFailure } from "@durable-agents/contracts";
import { serveGateway, type Gateway } from "@durable-agents/host-gateway";
import {
  acquireDataDirLock,
  dataDir,
  prepareDataDirectory,
  type DataDirLock,
  type StorageTrustSnapshot,
} from "@durable-agents/host-storage";
import { parseArgs, type CliArgs } from "./args.js";
import { openHostGeneration, type HostGeneration, storageFailure } from "./host.js";
import {
  createRuntimeController,
  RuntimeInvocationError,
  type RuntimeController,
} from "./runtime-controller.js";
import type { GenerationTeardownReport, OpenHostOptions } from "./host-contract.js";
import { createReloadPort, HOST_RELOAD_EXIT_CODE } from "./reload.js";
import { resolveWebUrl } from "./web-url-settings.js";
import { telemetrySettingsFromEnvironment } from "./telemetry-settings.js";
import { createOpenRouterModels, OPENROUTER_API_KEY_NAME } from "./openrouter.js";
import { errorCodeOf, openHostLog } from "./host-log.js";

export interface MainTestOptions {
  readonly dataDir: string;
  readonly runtime: OpenHostOptions["runtime"];
  readonly port: number;
  readonly stop: Promise<void>;
  readonly args: CliArgs;
  readonly reloadRequested?: Promise<"reload">;
  readonly documentsDirectory: string;
  readonly skillRoots: NonNullable<OpenHostOptions["skillRoots"]>;
  readonly sessionStorage?: OpenHostOptions["sessionStorage"];
  readonly onStarted?: (
    controller: RuntimeController,
    gateway: Gateway,
    rootSessionId: string | undefined,
  ) => void;
}

/** Production defaults are unchanged; test callers supply real storage and a scripted model. */
export async function runMain(test?: MainTestOptions): Promise<number> {
  const directory = test?.dataDir ?? dataDir();
  // The operator log remains the first process-owned resource.
  const log = openHostLog({ directory });
  if (test === undefined) {
    process.on("uncaughtException", (error: unknown) => {
      log.error("uncaught exception; exiting", errorCodeOf(error), error);
      process.exit(1);
    });
    process.on("unhandledRejection", (reason: unknown) => {
      log.error("unhandled rejection; exiting", errorCodeOf(reason), reason);
      process.exit(1);
    });
  }
  let claim: DataDirLock | undefined;
  let controller: RuntimeController | undefined;
  let gateway: Gateway | undefined;
  let shutdownStarted: Promise<void> | undefined;
  let failedPrompt = false;
  let exitCode = 0;
  // Only the selfdev supervisor installs reload_host in production. A test may
  // provide a reload completion event without installing the model tool.
  let confirmReload: () => void = () => {};
  const toolReloadRequested = new Promise<"reload">((resolve) => {
    confirmReload = () => resolve("reload");
  });
  const reload = test === undefined ? createReloadPort({ onApplied: confirmReload }) : undefined;

  try {
    const args = test?.args ?? parseArgs(process.argv.slice(2));
    const apiKey = test === undefined ? process.env[OPENROUTER_API_KEY_NAME] : undefined;
    if (test === undefined && (apiKey === undefined || apiKey.trim() === "")) {
      log.error(`${OPENROUTER_API_KEY_NAME} is not set`, "MISSING_API_KEY");
      throw new Error(`${OPENROUTER_API_KEY_NAME} is not set`);
    }
    const runtime =
      test !== undefined ? test.runtime : createOpenRouterModels({ apiKey: apiKey ?? "" });
    const options: OpenHostOptions = {
      dataDir: directory,
      runtime,
      telemetry:
        test === undefined
          ? telemetrySettingsFromEnvironment(process.env)
          : { durable: false, ai: false },
      settingsEnv:
        test === undefined ? process.env : { DURABLE_AGENTS_SANDBOX_MODE: "danger-full-access" },
      ...(test === undefined ? { webUrl: resolveWebUrl(process.env) } : {}),
      ...(test === undefined
        ? {}
        : {
            documentsDirectory: test.documentsDirectory,
            skillRoots: test.skillRoots,
            ...(test.sessionStorage === undefined ? {} : { sessionStorage: test.sessionStorage }),
          }),
      ...(reload === undefined ? {} : { reload }),
    };
    await prepareDataDirectory(directory);
    claim = await acquireDataDirLock(directory);
    const owner = claim;
    const firstGeneration = randomUUID();
    let lastHandle: HostGeneration | undefined;
    let latestSnapshot: StorageTrustSnapshot | undefined;
    const opened = await openHostGeneration(options, owner, firstGeneration);
    if (opened.kind === "opened") lastHandle = opened.handle;
    else latestSnapshot = opened.trustedSnapshot;
    const bindGateway = (handle: HostGeneration): HostGeneration => {
      let closing: Promise<GenerationTeardownReport> | undefined;
      return {
        ...handle,
        close: () =>
          (closing ??= (async () => {
            // The controller joins invocation leases first. A feed survives its opening
            // invocation: detach it before any generation-owned host resource closes.
            const served = gateway;
            let drainFailed = false;
            try {
              await served?.drainGeneration(handle.generation);
            } catch {
              drainFailed = true;
            }
            // A failed detach is a failed resource, not permission to skip every other
            // resource close. Gateway drain settles only after its attachments have stopped.
            const report = await handle.close();
            if (served === undefined) return report;
            const failure: HostFailure = {
              code: "HOST_RECOVERY_CLEANUP_INCOMPLETE",
              field: "gateway-feeds",
              phase: "cleanup",
              diagnostic: "Gateway feed teardown did not complete.",
            };
            return {
              ...report,
              kind: drainFailed ? ("incomplete" as const) : report.kind,
              resources: report.resources.map((resource) =>
                resource.resource !== "gateway-feeds"
                  ? resource
                  : drainFailed
                    ? { resource: "gateway-feeds" as const, kind: "failed" as const, failure }
                    : { resource: "gateway-feeds" as const, kind: "closed" as const },
              ),
              ...(drainFailed && report.originalFailure === undefined
                ? { originalFailure: failure }
                : {}),
            };
          })()),
      };
    };
    controller = createRuntimeController({
      claim: owner,
      initial:
        opened.kind === "opened"
          ? { kind: "ready", handle: bindGateway(opened.handle) }
          : {
              kind: "unavailable",
              generation: firstGeneration,
              failure: opened.failure,
              teardown: opened.teardown,
            },
      openRecovery: async (generation, previousFailure) => {
        // A later failed candidate may have accepted a newer checkpoint. Never fall back
        // to an older snapshot after that candidate has supplied one.
        latestSnapshot = lastHandle?.trustedSnapshot() ?? latestSnapshot;
        const result = await openHostGeneration(
          options,
          owner,
          generation,
          previousFailure,
          latestSnapshot,
          controller?.health().generation,
        );
        if (result.kind === "opened") {
          lastHandle = result.handle;
          latestSnapshot = result.handle.trustedSnapshot();
        } else if (result.trustedSnapshot !== undefined) {
          lastHandle = undefined;
          latestSnapshot = result.trustedSnapshot;
        }
        return result.kind === "opened"
          ? { kind: "opened", handle: bindGateway(result.handle) }
          : result;
      },
    });
    const processController = controller;
    gateway = await serveGateway(processController, test?.port ?? CHORD_PORT);
    test?.onStarted?.(
      processController,
      gateway,
      opened.kind === "opened" ? opened.handle.host.rootSessionId : undefined,
    );

    console.log(`data dir: ${owner.canonicalRoot}`);
    if (opened.kind === "opened") console.log(`session: ${opened.handle.host.rootSessionId}`);
    console.log(`chord: ws://127.0.0.1:${gateway.port}`);
    console.log(`provider: ${runtime.providerId}`);
    log.info(`host started (${runtime.providerId}) at ${owner.canonicalRoot}`);
    log.info(`chord listening on ws://127.0.0.1:${gateway.port}`);

    // A failed runtime remains behind this same gateway until the user recovers or stops.
    const stopped = test?.stop ?? waitForStop();
    const stopOrReload = Promise.race([
      stopped.then(() => "stopped" as const),
      test?.reloadRequested ?? toolReloadRequested,
    ]);
    if (args.prompt !== undefined) {
      const prompt = args.prompt;
      const requestId = args.requestId ?? randomUUID();
      const initialHealth = processController.health();
      if (initialHealth.kind !== "ready") {
        printPromptUnavailable();
        failedPrompt = true;
      } else {
        const promptRun = (async () => {
          try {
            const result = await processController.invoke(
              initialHealth.generation,
              "submitSession",
              (lease) =>
                lease.host.submitSession(
                  opened.kind === "opened" ? opened.handle.host.rootSessionId : "",
                  prompt,
                  requestId,
                ),
              BACKGROUND_CONTEXT,
            );
            console.log(`request: ${requestId}`);
            console.log(`submission: ${result.submissionId} ${result.status}`);
            if (result.answerText !== undefined) console.log(result.answerText);
            if (result.reason !== undefined) console.log(`unanswered: ${result.reason}`);
          } catch (error) {
            const failure = storageFailure(error);
            if (failure !== undefined) processController.fail(failure);
            const health = processController.health();
            if (
              failure !== undefined ||
              health.kind === "unavailable" ||
              health.kind === "recovering" ||
              error instanceof RuntimeInvocationError
            ) {
              printPromptUnavailable(
                failure ??
                  (health.kind === "unavailable" || health.kind === "recovering"
                    ? health.failure
                    : undefined),
              );
              failedPrompt = true;
              return;
            }
            throw error;
          }
        })();
        // Shutdown can abort the run; keep a losing rejection handled.
        void promptRun.catch(() => {});
        const outcome = await Promise.race([promptRun.then(() => "done" as const), stopOrReload]);
        if (outcome === "stopped") console.error("[durable-agents] stopped during the prompt run");
        else if (outcome === "reload" && !failedPrompt) exitCode = HOST_RELOAD_EXIT_CODE;
        // A losing prompt remains owned by its generation until the controller joins it.
      }
    }
    const ended = await stopOrReload;
    if (ended === "reload" && !failedPrompt) exitCode = HOST_RELOAD_EXIT_CODE;
    if (failedPrompt) exitCode = 1;
  } catch (error: unknown) {
    log.error("host failed; exiting", errorCodeOf(error), error);
    exitCode = 1;
    throw error;
  } finally {
    try {
      await shutdown();
    } finally {
      if (failedPrompt) exitCode = 1;
      log.info("host stopped");
      log.close();
    }
  }
  return exitCode;

  function printPromptUnavailable(failure?: HostFailure): void {
    const location =
      failure === undefined ? "cli.prompt" : "file" in failure ? failure.file : failure.field;
    console.error(
      `[durable-agents] ${failure?.code ?? "HOST_RUNTIME_UNAVAILABLE"} ${location}: ${failure?.diagnostic ?? "Runtime is unavailable."}`,
    );
  }

  /** Stop admission and close the gateway and generation once, retaining the claim on failure. */
  function shutdown(): Promise<void> {
    shutdownStarted ??= (async () => {
      const results = await Promise.allSettled([
        gateway?.close() ?? Promise.resolve(),
        controller?.shutdown() ?? claim?.release("preserve-unclean") ?? Promise.resolve(),
      ]);
      const failures = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (failures.length > 0)
        throw new AggregateError(
          failures.map((failure) => failure.reason),
          "shutdown failed",
        );
    })();
    return shutdownStarted;
  }

  function waitForStop(): Promise<void> {
    return new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = await runMain();
}
