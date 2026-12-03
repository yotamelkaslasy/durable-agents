import { rm } from "node:fs/promises";
import type { Context } from "@earendil-works/chord/context";
import type { HostFailure } from "@durable-agents/contracts";
import type { SessionRuntime as Runtime } from "@durable-agents/host-session";
import type { DataDirLock } from "@durable-agents/host-storage";
import type { Subagents } from "@durable-agents/host-subagent";
import type { HostTools } from "@durable-agents/host-tools";
import type {
  GenerationTeardownReport,
  ResourceClose,
  TeardownResource,
} from "../host-contract.js";
import type { BackendTelemetry } from "../telemetry.js";
import type { ViewCache } from "../view/cache.js";

export interface HostCloseDeps {
  readonly disposeGoalDriver: () => void;
  readonly disposeGoalWatch: () => void;
  readonly disposeJobNotices: () => void;
  readonly disposeJobRosterRefresh: () => void;
  readonly disposeJobJournal: () => Promise<void>;
  readonly markClosing: () => void;
  readonly disposeTitleRequests: () => void;
  readonly disposeSchedule: () => Promise<void>;
  readonly subagents: Subagents;
  readonly terminals: () => Promise<void>;
  readonly hostTools: HostTools;
  readonly lsp: { dispose(): Promise<void> };
  readonly view: ViewCache;
  readonly disposePresentation: () => void;
  readonly runtime: Runtime;
  readonly context: Context;
  readonly tempPaths: ReadonlySet<string>;
  readonly telemetry: BackendTelemetry;
  /** Only the public convenience opener owns a lock; controller generations borrow it. */
  readonly lock?: DataDirLock;
}

function cleanupFailure(resource: TeardownResource): HostFailure {
  return {
    code: "HOST_RECOVERY_CLEANUP_INCOMPLETE",
    field: resource,
    phase: "cleanup",
    diagnostic: "Resource teardown did not complete.",
  };
}

/** Every acquired resource is attempted, even after another resource failed. */
export async function closeHostGeneration(
  deps: HostCloseDeps,
  generation: string,
  originalFailure?: HostFailure,
): Promise<GenerationTeardownReport> {
  const resources: ResourceClose[] = [];
  const step = async (resource: TeardownResource, close: () => void | Promise<void>) => {
    try {
      await close();
      resources.push({ resource, kind: "closed" });
    } catch {
      resources.push({ resource, kind: "failed", failure: cleanupFailure(resource) });
    }
  };
  await step("goal-driver", deps.disposeGoalDriver);
  await step("goal-watch", deps.disposeGoalWatch);
  await step("job-notices", deps.disposeJobNotices);
  await step("job-roster", deps.disposeJobRosterRefresh);
  await step("title-requests", () => {
    deps.markClosing();
    deps.disposeTitleRequests();
  });
  await step("schedule", deps.disposeSchedule);
  await step("subagents", () => deps.subagents.dispose());
  await step("terminals", deps.terminals);
  await step("tools", () => deps.hostTools.close());
  await step("job-journal", deps.disposeJobJournal);
  await step("lsp", () => deps.lsp.dispose());
  await step("presentation", deps.disposePresentation);
  await step("view", () => deps.view.dispose());
  await step("harness", () => deps.runtime.close(deps.context));
  await step("temporary-paths", async () => {
    const results = await Promise.allSettled(
      [...deps.tempPaths].map((path) => rm(path, { recursive: true, force: true })),
    );
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("temporary path cleanup failed");
    }
  });
  await step("telemetry", () => deps.telemetry.close());
  // The controller owns these two lifetimes and joins them before this close call.
  resources.push({ resource: "invocations", kind: "not-acquired" });
  resources.push({ resource: "gateway-feeds", kind: "not-acquired" });
  return {
    generation,
    kind: resources.every((resource) => resource.kind !== "failed") ? "complete" : "incomplete",
    resources,
    pendingInvocationIds: [],
    ...(originalFailure === undefined ? {} : { originalFailure }),
  };
}

/** The convenience Host releases its own claim only after a proved healthy close. */
export function createHostClose(deps: HostCloseDeps): () => Promise<void> {
  let close: Promise<void> | undefined;
  return () => (close ??= closeHostOnce(deps));
}

/** A repeated or concurrent close joins the first teardown instead of running it again. */
async function closeHostOnce(deps: HostCloseDeps): Promise<void> {
  const report = await closeHostGeneration(deps, "00000000-0000-4000-8000-000000000000");
  const ended = await deps.runtime.closed;
  await deps.lock?.release(
    report.kind === "complete" && ended.kind === "closed" ? "clean" : "preserve-unclean",
  );
  if (report.kind !== "complete") {
    throw new Error(
      `host close incomplete: ${report.resources
        .filter((resource) => resource.kind === "failed")
        .map((resource) => resource.resource)
        .join(", ")}`,
    );
  }
}
