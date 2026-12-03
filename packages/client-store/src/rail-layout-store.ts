/**
 * Per-session right-rail layout: which tab the reader last had selected, and whether the column
 * was open for this session.
 *
 * Ported from the reference's `components/layout/right-rail-tabs.ts` layout half
 * (`dc.rail.v1.<session>`, cap 20 sessions, `savedAt` eviction), onto this repo's store seat and
 * with the reference's dockkit tab array narrowed to the one tab id this rail can restore. The
 * open state lives here because it is a per-session fact — the reference's record carries it for
 * the same reason — and is mirrored to the `rail_state` cookie only as the first-paint hint
 * (`./components/layout/right-rail-tabs.ts`). The dragged width is frame-wide and is cookie-only.
 *
 * Storage rules are this repo's (`./store-storage.ts` and the store Agent Note): one JSON key per
 * session, guarded access that degrades to memory, hydration in an effect behind `hasHydrated`
 * (never at module load), and a strict `savedAt` stamp so eviction order is total instead of
 * leaning on `localStorage` enumeration order.
 */
import { RIGHT_RAIL_TABS } from "./right-rail-request.js";
import { createAppStore } from "./create-app-store.js";
import {
  readStoredJson,
  removeStoredKey,
  storedKeysWithPrefix,
  writeStoredJson,
} from "./store-storage.js";

/** One localStorage key per session. This repo's namespace, not the reference's `dc.rail.v1.`. */
export const RAIL_LAYOUT_STORAGE_PREFIX = "da.rail.v1.";

/** Sessions whose layout survives a reload. The reference's `RAIL_LAYOUT_SESSION_CAP`. */
export const RAIL_LAYOUT_SESSION_CAP = 20;

type RightRailTabId = (typeof RIGHT_RAIL_TABS)[number];

/** The stored record: the selected tab, the session's open state, and its write stamp. */
export interface RailLayout {
  readonly activeTabId: RightRailTabId;
  readonly open: boolean;
  readonly savedAt: number;
}

type RailLayoutState = {
  /** Layouts by session. Null-prototype: a session id can never land on a prototype key. */
  layouts: Record<string, RailLayout>;
  hasHydrated: boolean;
  /**
   * Persist one session's layout, stamped now so the write also records the session's recency.
   * The rail calls this for a tab selection and for an open/close; both are layout changes.
   */
  saveLayout: (sessionId: string, activeTabId: RightRailTabId, open: boolean) => void;
  /** Read every stored layout once. Effect-only, after paint; never at module load. */
  hydrate: () => void;
};

const INITIAL_STATE = {
  layouts: Object.create(null) as Record<string, RailLayout>,
  hasHydrated: false,
} as const satisfies Omit<RailLayoutState, "saveLayout" | "hydrate">;

/** The newest stamp this module has handed out, in memory or read back from storage. */
let lastStamp = 0;

function layoutKey(sessionId: string): string {
  return `${RAIL_LAYOUT_STORAGE_PREFIX}${sessionId}`;
}

function sessionIdOf(key: string): string {
  return key.slice(RAIL_LAYOUT_STORAGE_PREFIX.length);
}

/** A record keyed by session id. Null-prototype for the reason `INITIAL_STATE` does. */
function sessionRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/** Copy one session record without losing its null prototype to an object spread. */
function copyRecord<T>(source: Record<string, T>): Record<string, T> {
  return Object.assign(sessionRecord<T>(), source);
}

/**
 * A strictly increasing write stamp. `Date.now()` alone ties two writes in one millisecond, and a
 * tie would put eviction order back on enumeration order; seeding from storage on hydration keeps
 * the order total across a reload.
 */
function nextStamp(): number {
  const now = Date.now();
  lastStamp = now > lastStamp ? now : lastStamp + 1;
  return lastStamp;
}

function isTabId(value: unknown): value is RightRailTabId {
  return typeof value === "string" && (RIGHT_RAIL_TABS as readonly string[]).includes(value);
}

/**
 * Decode one stored layout. A record this build cannot read is absent, not defaulted: an
 * unreadable choice must not replace the strip's first tab with a guess.
 */
function decodeLayout(value: unknown): RailLayout | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { activeTabId, open, savedAt } = value as {
    activeTabId?: unknown;
    open?: unknown;
    savedAt?: unknown;
  };
  if (!isTabId(activeTabId)) return null;
  // A stamp in the future is not credible data and must not outrank every layout this browser
  // writes from here on; clamp it to now, as the reference does.
  const at =
    typeof savedAt === "number" && Number.isFinite(savedAt) ? Math.min(savedAt, Date.now()) : 0;
  // A record written before the field existed reads as closed, the reference's own default.
  return { activeTabId, open: open === true, savedAt: at };
}

/** Read every stored layout, without applying the session cap. */
function readStoredLayouts(): Record<string, RailLayout> {
  const layouts = sessionRecord<RailLayout>();
  for (const key of storedKeysWithPrefix(RAIL_LAYOUT_STORAGE_PREFIX)) {
    const sessionId = sessionIdOf(key);
    if (sessionId.length === 0) continue;
    const layout = decodeLayout(readStoredJson(key));
    if (layout === null) continue;
    layouts[sessionId] = layout;
    if (layout.savedAt > lastStamp) lastStamp = layout.savedAt;
  }
  return layouts;
}

/**
 * Keep the newest `RAIL_LAYOUT_SESSION_CAP` sessions, oldest `savedAt` first, ties broken by key so
 * the order is total. `keepSessionId` is never a candidate: a backwards clock step or a stored
 * future stamp must not make the session the reader is using the first casualty.
 */
function capLayouts(
  layouts: Record<string, RailLayout>,
  keepSessionId?: string,
): { readonly kept: Record<string, RailLayout>; readonly evicted: readonly string[] } {
  const entries = Object.entries(layouts);
  if (entries.length <= RAIL_LAYOUT_SESSION_CAP) return { kept: layouts, evicted: [] };
  const oldestFirst = [...entries].sort(
    (left, right) =>
      left[1].savedAt - right[1].savedAt || (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0),
  );
  const overflow = entries.length - RAIL_LAYOUT_SESSION_CAP;
  const preferred = oldestFirst.filter(([sessionId]) => sessionId !== keepSessionId);
  const evicted = preferred.slice(0, overflow).map(([sessionId]) => sessionId);
  const dropped = new Set(evicted);
  const kept = sessionRecord<RailLayout>();
  for (const [sessionId, layout] of entries) {
    if (!dropped.has(sessionId)) kept[sessionId] = layout;
  }
  return { kept, evicted };
}

/** Bound the key space after a write, dropping the evicted keys with the memory records. */
function capAndEvict(keepSessionId: string): void {
  const layouts = readStoredLayouts();
  const { evicted } = capLayouts(layouts, keepSessionId);
  for (const sessionId of evicted) removeStoredKey(layoutKey(sessionId));
}

export const useRailLayoutStore = createAppStore<RailLayoutState>("rail-layout", (set, get) => ({
  ...INITIAL_STATE,
  saveLayout: (sessionId, activeTabId, open) => {
    if (sessionId.length === 0) return;
    const layout: RailLayout = { activeTabId, open, savedAt: nextStamp() };
    const next = copyRecord(get().layouts);
    next[sessionId] = layout;
    writeStoredJson(layoutKey(sessionId), layout);
    // The record just written is the one write that may not be evicted by its own cap pass.
    capAndEvict(sessionId);
    const { kept } = capLayouts(next, sessionId);
    set({ layouts: kept });
  },
  hydrate: () => {
    if (get().hasHydrated) return;
    // A choice made before hydration lands wins over the stored one, and the cap keeps the
    // evicted sessions out of both memory and storage.
    const merged = Object.assign(readStoredLayouts(), copyRecord(get().layouts));
    const { kept, evicted } = capLayouts(merged);
    for (const sessionId of evicted) removeStoredKey(layoutKey(sessionId));
    set({ layouts: kept, hasHydrated: true });
  },
}));

/** Read one session's stored tab choice; absent means the strip's default. */
export function railActiveTabOf(
  layouts: Readonly<Record<string, RailLayout>>,
  sessionId: string,
): RightRailTabId | undefined {
  return layouts[sessionId]?.activeTabId;
}
