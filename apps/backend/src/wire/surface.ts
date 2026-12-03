import type { Models } from "@earendil-works/pi-ai";
import type { CatalogEntry } from "@durable-agents/contracts";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";
import { bindJobsWire } from "./jobs.js";
import { bindScheduleWire } from "./schedule.js";
import { bindLspWire } from "./lsp.js";
import { bindPolicyWire } from "./policy.js";
import { bindProjectWire } from "./project.js";
import { bindSessionWire } from "./session.js";
import { bindSettingsWire } from "./settings.js";
import { bindWorkspaceWire } from "./workspace.js";

export interface HostSurfaceDeps extends HostServices {
  readonly rootSessionId: string;
  readonly closed: Promise<"closed" | "failed">;
  /** Classified failure retained before the convenience `closed` result narrows it. */
  readonly ended?: Host["ended"];
  readonly close: () => Promise<void>;
  readonly models: Models;
  readonly providerId: string;
}

/**
 * Builds the public `Host` from the opened services. The object is the composition
 * root's one return value: the root facts, per-conversation reads, the six capability
 * binders (each a `Pick<Host, ...>` over the services object), the model catalog, and
 * the close sequence.
 */
export function createHostSurface(deps: HostSurfaceDeps): Host {
  const services: HostServices = deps;
  return {
    dataDir: deps.dataDir,
    rootSessionId: deps.rootSessionId,
    closed: deps.closed,
    ...(deps.ended === undefined ? {} : { ended: deps.ended }),
    snapshot: () => deps.feed.snapshot(deps.root),
    // The documented contract is the root conversation; each other session has its
    // own wait through its conversation handle.
    settled: () => deps.root.waitForIdle(deps.context),
    ...bindSessionWire(services),
    ...bindWorkspaceWire(services),
    ...bindPolicyWire(services),
    ...bindProjectWire(services),
    ...bindLspWire(services),
    ...bindSettingsWire(services),
    ...bindJobsWire(services),
    ...bindScheduleWire(services),
    // The model collection stays the host's; the session lifecycle's catalog is the
    // one read it makes of it.
    listModels: () => listModels(deps.models, deps.providerId),
    close: deps.close,
  };
}

function listModels(models: Models, providerId: string): CatalogEntry[] {
  return models.getModels(providerId).map((model) => ({
    id: model.id,
    name: model.name,
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
  }));
}
