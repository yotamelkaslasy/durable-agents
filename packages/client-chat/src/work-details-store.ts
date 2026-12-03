/**
 * The reader's chat display preferences: work-details mode, collapse timing, folded
 * replies, and the performance-and-usage detail level, in one browser-local object
 * under `da.work-details`.
 *
 * These are display preferences, not host facts. They must survive a reload without
 * the host, and they must paint on the client only: hydration is an effect after
 * paint, so the server and the first client render agree on the defaults. A stored
 * document from the mode-only generation (`{ mode }`) reads its missing fields as the
 * defaults; the next write persists all four.
 */
import { createAppStore, readStoredJson, writeStoredJson } from "@durable-agents/client-store";
import {
  asPerformanceUsage,
  DEFAULT_PERFORMANCE_USAGE,
  type PerformanceUsageMode,
} from "./performance-usage.ts";
import {
  asCollapseTiming,
  asFoldedReplies,
  asWorkDetailsMode,
  DEFAULT_COLLAPSE_TIMING,
  DEFAULT_FOLDED_REPLIES,
  DEFAULT_WORK_DETAILS_MODE,
  type CollapseTiming,
  type FoldedReplies,
  type WorkDetailsMode,
} from "@durable-agents/client-transcript";

/** One browser key; the value is `{ mode, collapseTiming, foldedReplies }`. */
const WORK_DETAILS_STORAGE_KEY = "da.work-details";

/** The four preferences one reader has chosen. */
export type WorkDetailsPreferences = {
  readonly mode: WorkDetailsMode;
  readonly collapseTiming: CollapseTiming;
  readonly foldedReplies: FoldedReplies;
  readonly performanceUsage: PerformanceUsageMode;
};

type WorkDetailsState = WorkDetailsPreferences & {
  hasHydrated: boolean;
  /** Stage one mode and persist all three preferences. */
  setMode: (mode: WorkDetailsMode) => void;
  /** Stage one collapse timing and persist it beside the other two. */
  setCollapseTiming: (timing: CollapseTiming) => void;
  /** Stage one folded-replies choice and persist it beside the other two. */
  setFoldedReplies: (replies: FoldedReplies) => void;
  /** Stage one performance-and-usage choice and persist it beside the other three. */
  setPerformanceUsage: (mode: PerformanceUsageMode) => void;
  /** Read the stored preferences once. Effect-only; the hook is the only caller. */
  hydrate: () => void;
};

const DEFAULTS: WorkDetailsPreferences = {
  mode: DEFAULT_WORK_DETAILS_MODE,
  collapseTiming: DEFAULT_COLLAPSE_TIMING,
  foldedReplies: DEFAULT_FOLDED_REPLIES,
  performanceUsage: DEFAULT_PERFORMANCE_USAGE,
};

/** Read the stored preferences, folding an unfamiliar value onto its default. */
function storedPreferences(): WorkDetailsPreferences {
  const value = readStoredJson(WORK_DETAILS_STORAGE_KEY);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULTS;
  const stored = value as {
    mode?: unknown;
    collapseTiming?: unknown;
    foldedReplies?: unknown;
    performanceUsage?: unknown;
  };
  return {
    mode: asWorkDetailsMode(stored.mode as string | undefined) ?? DEFAULT_WORK_DETAILS_MODE,
    collapseTiming:
      asCollapseTiming(stored.collapseTiming as string | undefined) ?? DEFAULT_COLLAPSE_TIMING,
    foldedReplies:
      asFoldedReplies(stored.foldedReplies as string | undefined) ?? DEFAULT_FOLDED_REPLIES,
    performanceUsage:
      asPerformanceUsage(stored.performanceUsage as string | undefined) ??
      DEFAULT_PERFORMANCE_USAGE,
  };
}

/** The persisted slice: the four preferences, never `hasHydrated`. */
function storedSlice(store: WorkDetailsPreferences): WorkDetailsPreferences {
  return {
    mode: store.mode,
    collapseTiming: store.collapseTiming,
    foldedReplies: store.foldedReplies,
    performanceUsage: store.performanceUsage,
  };
}

/** Persist and publish one next value, so every writer keeps the whole object current. */
function writePreferences(
  set: (partial: Partial<WorkDetailsState>) => void,
  next: WorkDetailsPreferences,
): void {
  writeStoredJson(WORK_DETAILS_STORAGE_KEY, next);
  set(next);
}

export const useWorkDetailsStore = createAppStore<WorkDetailsState>("work-details", (set, get) => ({
  ...DEFAULTS,
  hasHydrated: false,
  setMode: (mode) => {
    const next = asWorkDetailsMode(mode) ?? DEFAULT_WORK_DETAILS_MODE;
    writePreferences(set, { ...storedSlice(get()), mode: next });
  },
  setCollapseTiming: (timing) => {
    const next = asCollapseTiming(timing) ?? DEFAULT_COLLAPSE_TIMING;
    writePreferences(set, { ...storedSlice(get()), collapseTiming: next });
  },
  setFoldedReplies: (replies) => {
    const next = asFoldedReplies(replies) ?? DEFAULT_FOLDED_REPLIES;
    writePreferences(set, { ...storedSlice(get()), foldedReplies: next });
  },
  setPerformanceUsage: (mode) => {
    const next = asPerformanceUsage(mode) ?? DEFAULT_PERFORMANCE_USAGE;
    writePreferences(set, { ...storedSlice(get()), performanceUsage: next });
  },
  hydrate: () => {
    if (get().hasHydrated) return;
    set({ ...storedPreferences(), hasHydrated: true });
  },
}));
