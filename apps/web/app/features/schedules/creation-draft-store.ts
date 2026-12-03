import {
  createAppStore,
  readStoredJsonChecked,
  writeStoredJsonChecked,
} from "@durable-agents/client-store";
import type { ScheduleCreateInput } from "@durable-agents/contracts";
import {
  emptyTiming,
  parseTiming,
  TIMING_KINDS,
  type TimingDraft,
} from "./schedule-timing-input.ts";

export const CREATION_STORAGE_KEY = "da-schedule-creation-v1";
export interface CreationDraft {
  title: string;
  prompt: string;
  targetKind: "" | "session" | "new_once" | "new";
  sessionId: string;
  workspaceId: string;
  timing: TimingDraft;
}
type FrozenAttempt = { input: ScheduleCreateInput } & (
  | { phase: "unknown" }
  | { phase: "accepted" | "deleted"; taskId: string }
);
export interface CreationRecord {
  version: 1;
  revision: number;
  draft: CreationDraft;
  attempt: FrozenAttempt | null;
}
export const emptyDraft = (): CreationDraft => ({
  title: "",
  prompt: "",
  targetKind: "",
  sessionId: "",
  workspaceId: "",
  timing: emptyTiming(),
});
const emptyRecord = (revision = 0): CreationRecord => ({
  version: 1,
  revision,
  draft: emptyDraft(),
  attempt: null,
});
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(value: Record<string, unknown>, keys: readonly string[]) {
  return (
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key))
  );
}
export function draftInput(draft: CreationDraft, requestId: string): ScheduleCreateInput {
  if (!draft.title.trim() || draft.title.length > 120)
    throw new Error("Title is required (up to 120 characters).");
  if (!draft.prompt.trim() || draft.prompt.length > 4000)
    throw new Error("Instruction is required (up to 4000 characters).");
  const timing = parseTiming(draft.timing);
  if (draft.targetKind === "session") {
    if (!draft.sessionId) throw new Error("Choose an existing session.");
    return {
      requestId,
      title: draft.title,
      prompt: draft.prompt,
      timing,
      target: { kind: "session", sessionId: draft.sessionId },
    };
  }
  if (draft.targetKind === "new" || draft.targetKind === "new_once") {
    if (!draft.workspaceId) throw new Error("Choose a registered workspace.");
    return {
      requestId,
      title: draft.title,
      prompt: draft.prompt,
      timing,
      target: { kind: draft.targetKind, workspaceId: draft.workspaceId },
    };
  }
  throw new Error("Choose a delivery target kind.");
}
/** Strict local schema: damaged pending data must never mint a replacement identity. */
export function decodeCreationRecord(value: unknown): CreationRecord | null {
  if (
    !object(value) ||
    !exact(value, ["version", "revision", "draft", "attempt"]) ||
    value.version !== 1 ||
    !Number.isSafeInteger(value.revision) ||
    Number(value.revision) < 0 ||
    !object(value.draft)
  )
    return null;
  const d = value.draft;
  if (
    !exact(d, ["title", "prompt", "targetKind", "sessionId", "workspaceId", "timing"]) ||
    !["title", "prompt", "sessionId", "workspaceId"].every((key) => typeof d[key] === "string") ||
    !["", "session", "new_once", "new"].includes(String(d.targetKind)) ||
    !object(d.timing)
  )
    return null;
  const t = d.timing;
  if (
    !exact(t, ["kind", "at", "seconds", "time", "timeZone", "weekdays", "expression", "rrule"]) ||
    !TIMING_KINDS.some((kind) => kind === t.kind) ||
    !Object.values(t).every((item) => typeof item === "string")
  )
    return null;
  const draft: CreationDraft = {
    title: String(d.title),
    prompt: String(d.prompt),
    targetKind: d.targetKind as CreationDraft["targetKind"],
    sessionId: String(d.sessionId),
    workspaceId: String(d.workspaceId),
    timing: {
      kind: t.kind as TimingDraft["kind"],
      at: String(t.at),
      seconds: String(t.seconds),
      time: String(t.time),
      timeZone: String(t.timeZone),
      weekdays: String(t.weekdays),
      expression: String(t.expression),
      rrule: String(t.rrule),
    },
  };
  let attempt: FrozenAttempt | null = null;
  if (value.attempt !== null) {
    const a = value.attempt;
    if (
      !object(a) ||
      !object(a.input) ||
      !exact(a, a.phase === "unknown" ? ["input", "phase"] : ["input", "phase", "taskId"]) ||
      !["unknown", "accepted", "deleted"].includes(String(a.phase)) ||
      typeof a.input.requestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        a.input.requestId,
      )
    )
      return null;
    try {
      const expected = draftInput(draft, a.input.requestId);
      if (JSON.stringify(expected) !== JSON.stringify(a.input)) return null;
      attempt =
        a.phase === "unknown"
          ? { input: expected, phase: "unknown" }
          : typeof a.taskId === "string" && a.taskId
            ? { input: expected, phase: a.phase as "accepted" | "deleted", taskId: a.taskId }
            : null;
      if (!attempt) return null;
    } catch {
      return null;
    }
  }
  return { version: 1, revision: Number(value.revision), draft, attempt };
}
interface DraftStore {
  record: CreationRecord;
  hasHydrated: boolean;
  storageError: string | null;
  corrupt: boolean;
  hydrate: () => void;
  edit: (draft: CreationDraft) => void;
  freeze: (input: ScheduleCreateInput) => boolean;
  persist: () => boolean;
  matches: (id: string, revision: number) => boolean;
  refuse: (id: string, revision: number) => void;
  complete: (
    id: string,
    revision: number,
    phase: "accepted" | "deleted",
    taskId: string,
  ) => boolean;
  discard: () => boolean;
}
export const useCreationDraftStore = createAppStore<DraftStore>(
  "schedule-creation",
  (set, get) => ({
    record: emptyRecord(),
    hasHydrated: false,
    storageError: null,
    corrupt: false,
    hydrate: () => {
      if (get().hasHydrated) return;
      const result = readStoredJsonChecked(CREATION_STORAGE_KEY, "session");
      if (!result.ok) {
        set({ hasHydrated: true, storageError: result.message, corrupt: true });
        return;
      }
      if (!result.present) {
        set({ hasHydrated: true });
        return;
      }
      const record = decodeCreationRecord(result.value);
      set(
        record
          ? { record, hasHydrated: true }
          : {
              hasHydrated: true,
              corrupt: true,
              storageError:
                "Saved creation data is damaged. Copy any recoverable information, then explicitly discard it.",
            },
      );
    },
    persist: () => {
      const result = writeStoredJsonChecked(CREATION_STORAGE_KEY, get().record, "session");
      set({ storageError: result.ok ? null : result.message });
      return result.ok;
    },
    edit: (draft) => {
      if (get().record.attempt || get().corrupt) return;
      set({ record: { ...get().record, revision: get().record.revision + 1, draft } });
      get().persist();
    },
    freeze: (input) => {
      if (get().record.attempt || get().corrupt || !get().hasHydrated) return false;
      set({
        record: {
          ...get().record,
          revision: get().record.revision + 1,
          attempt: { phase: "unknown", input },
        },
      });
      return get().persist();
    },
    matches: (id, revision) =>
      get().record.revision === revision && get().record.attempt?.input.requestId === id,
    refuse: (id, revision) => {
      if (!get().matches(id, revision)) return;
      const previous = get().record;
      const next = { ...previous, attempt: null, revision: revision + 1 };
      const result = writeStoredJsonChecked(CREATION_STORAGE_KEY, next, "session");
      if (result.ok) set({ record: next, storageError: null });
      else set({ storageError: result.message });
    },
    complete: (id, revision, phase, taskId) => {
      if (!get().matches(id, revision)) return false;
      const result = writeStoredJsonChecked(
        CREATION_STORAGE_KEY,
        emptyRecord(revision + 1),
        "session",
      );
      if (result.ok) {
        set({ record: emptyRecord(revision + 1), storageError: null });
        return true;
      }
      const record = get().record;
      const input = record.attempt?.input;
      if (input)
        set({
          record: { ...record, attempt: { input, phase, taskId } },
          storageError: result.message,
        });
      return false;
    },
    discard: () => {
      const next = emptyRecord(get().record.revision + 1);
      const result = writeStoredJsonChecked(CREATION_STORAGE_KEY, next, "session");
      if (!result.ok) {
        set({ storageError: result.message });
        return false;
      }
      set({ record: next, corrupt: false, storageError: null });
      return true;
    },
  }),
);
