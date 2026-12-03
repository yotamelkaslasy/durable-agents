/**
 * One request to seat a tab in the right rail, and nothing else.
 *
 * The header's Changes chip lives outside the chat page and the right rail is a different surface
 * (W4's), so the chip cannot open the rail directly. It records a request here; the rail, which
 * owns the tabs and is mounted per session, applies it — open, focus — and consumes it. This is an
 * interaction, not state: nothing is persisted, nothing is replayed after a reload, and a remount
 * must not re-apply a stale request, which is why applying is an atomic read-and-clear.
 *
 * The reference's `rail-tab-store` carried a content address and a session id as well, because its
 * rail seated document and plan tabs addressed by path. This rail's catalogue is one session tab,
 * so the request is the tab id alone. The Changes chip is its writer.
 *
 * Jobs are not a request target: upstream's roster is the session-header popover and the local rail tab
 * is retired (PLAN.md §9 #12), so the header's jobs control writes no rail request.
 *
 * Closed tab set: the reference's Plan tab, Document preview tab and Jobs tab are all gone — the
 * session's plan lives in the composer's plan panel, the Document preview reads workspace files
 * (no browser file-read method here), and jobs are the header popover's. None is a request target.
 */
import { createAppStore } from "./create-app-store.js";

/** The tabs the rail can be asked to seat. */
export const RIGHT_RAIL_TABS = ["changes"] as const;

export type RightRailTabId = (typeof RIGHT_RAIL_TABS)[number];

/**
 * One pending request. `requestId` makes every request distinct, even one that names a tab that is
 * already open: the rail opens and focuses on each distinct request, and a consumer that compares
 * ids can tell a replay from a new click.
 */
export interface RightRailTabRequest {
  readonly tabId: RightRailTabId;
  readonly requestId: number;
}

type RightRailRequestState = {
  /** The unconsumed request, or null. An interaction, never a mirror of host state. */
  request: RightRailTabRequest | null;
  /** One write: record a request, whether or not one was already pending. */
  requestTab: (tabId: RightRailTabId) => void;
  /** Apply once: return the pending request and clear it, so a remount cannot repeat it. */
  consume: () => RightRailTabRequest | null;
  /** Drop a pending request without applying it (a session change, a test reset). */
  clear: () => void;
};

/** Module-scoped so a request id never repeats while the page is alive. */
let nextRequestId = 0;

export const useRightRailRequestStore = createAppStore<RightRailRequestState>(
  "right-rail-request",
  (set, get) => ({
    request: null,
    requestTab: (tabId) => {
      nextRequestId += 1;
      set({ request: { tabId, requestId: nextRequestId } });
    },
    consume: () => {
      const { request } = get();
      if (request !== null) set({ request: null });
      return request;
    },
    clear: () => set({ request: null }),
  }),
);

/** The chip's write path: ask the rail to seat `tabId`. */
export function requestRightRailTab(tabId: RightRailTabId): void {
  useRightRailRequestStore.getState().requestTab(tabId);
}

/** The rail's read path: take the pending request exactly once. */
export function consumeRightRailTabRequest(): RightRailTabRequest | null {
  return useRightRailRequestStore.getState().consume();
}

/** Drop a pending request that no rail will apply. */
export function clearRightRailTabRequest(): void {
  useRightRailRequestStore.getState().clear();
}
