import { killJob, readJobOutput } from "@durable-agents/host-jobs";
import { requireConversation } from "@durable-agents/host-session";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

/** The job roster's wire surface: the reader's own stop and retained-output reads. */
export function bindJobsWire(
  services: Pick<HostServices, "runtime" | "context" | "jobs" | "resolveSession">,
): Pick<Host, "cancelJob" | "jobOutput"> {
  const { runtime, context, jobs, resolveSession } = services;
  return {
    cancelJob: async (id, jobId) => {
      // The job registry keys by the internal numeric conversation id; resolve once.
      const target = String(resolveSession(id));
      await requireConversation(runtime, context, target);
      killJob(jobs, target, jobId);
    },
    jobOutput: async (id, jobId, from) => {
      const target = String(resolveSession(id));
      await requireConversation(runtime, context, target);
      // The coordinate is the page's own cursor; an omitted one reads from the
      // oldest retained byte (the view function defaults it, never the wire code).
      return readJobOutput(jobs, target, jobId, from);
    },
  };
}
