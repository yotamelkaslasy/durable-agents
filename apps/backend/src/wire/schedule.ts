import type { ScheduleTaskView } from "@durable-agents/contracts";
import type { ScheduleCreateRequest, ScheduleEditRequest } from "@durable-agents/host-schedule";

import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

type ScheduleMethods = Pick<
  Host,
  | "listSchedules"
  | "createSchedule"
  | "createScheduleIdempotent"
  | "lookupScheduleCreation"
  | "editSchedule"
  | "removeSchedule"
  | "runNowSchedule"
  | "watchSchedulesChanged"
>;

/**
 * The scheduler's app surface: the reads and mutations the wire remote and the tools'
 * operation set call. The binder is thin on purpose — the service owns the document, the
 * runtime owns the timer, and the open step owns delivery.
 */
export function bindScheduleWire(services: Pick<HostServices, "schedule">): ScheduleMethods {
  const { schedule } = services;
  return {
    listSchedules: async (): Promise<readonly ScheduleTaskView[]> => schedule.list(),
    watchSchedulesChanged: (listener: () => void): (() => void) => schedule.subscribe(listener),
    createScheduleIdempotent: (input) => schedule.createIdempotent(input),
    lookupScheduleCreation: (input) => schedule.lookupCreation(input),
    createSchedule: (request: ScheduleCreateRequest): Promise<ScheduleTaskView> =>
      schedule.create(request),
    editSchedule: (id: string, request: ScheduleEditRequest): Promise<ScheduleTaskView> =>
      schedule.edit(id, request),
    removeSchedule: async (id: string): Promise<void> => {
      await schedule.remove(id);
    },
    runNowSchedule: (id: string): Promise<ScheduleTaskView> => schedule.runNow(id),
  };
}
