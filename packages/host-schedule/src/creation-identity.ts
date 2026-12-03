import { createHash } from "node:crypto";
import type { ScheduleCreateInput } from "@durable-agents/contracts";

/** Versioned fixed-order JSON tuples, encoded as UTF-8; supplied text and order are exact. */
export function creationFingerprint(input: ScheduleCreateInput): string {
  const t = input.timing;
  let timing: readonly unknown[];
  switch (t.kind) {
    case "at":
      timing = [t.kind, t.at];
      break;
    case "after":
      timing = [t.kind, t.afterSeconds];
      break;
    case "every":
      timing = [t.kind, t.everySeconds];
      break;
    case "daily":
      timing = [t.kind, t.time, t.timeZone];
      break;
    case "weekly":
      timing = [t.kind, t.time, t.timeZone, t.weekdays];
      break;
    case "cron":
      timing = [t.kind, t.expression, t.timeZone];
      break;
    case "rrule":
      timing = [t.kind, t.rrule];
      break;
    default:
      return assertNever(t);
  }
  const target = input.target;
  const destination =
    target.kind === "session" ? [target.kind, target.sessionId] : [target.kind, target.workspaceId];
  return createHash("sha256")
    .update(JSON.stringify([1, input.title, input.prompt, timing, destination]), "utf8")
    .digest("hex");
}
function assertNever(value: never): never {
  throw new TypeError("Unhandled timing: " + String(value));
}
