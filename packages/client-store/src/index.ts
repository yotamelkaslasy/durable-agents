/**
 * Client UI stores: the one factory, the browser-storage seam, and the stores whose only
 * dependencies are this package and `@durable-agents/contracts`.
 *
 * Server facts stay on the Chord view (`SessionView` / `Directory`); a store here holds
 * UI state only — preferences, disclosure, layout, requests served by the shell. A store
 * tied to a feature module still in the page (composer drafts) stays in `apps/web/app/stores`
 * until that feature moves.
 */
export { createAppStore } from "./create-app-store.js";
export type { AppStoreInitializer } from "./create-app-store.js";
export {
  persistOnChange,
  readStoredJson,
  readStoredJsonChecked,
  writeStoredJsonChecked,
  removeStoredKeyChecked,
  removeStoredKey,
  removeStoredKeys,
  storedKeysWithPrefix,
  writeStoredJson,
} from "./store-storage.js";
export type {
  StorageMode,
  StorageFailureCode,
  StorageFailure,
  StorageReadResult,
  StorageWriteResult,
} from "./store-storage.js";
export { CHAT_VIEW_STORAGE_KEY, useChatViewStore } from "./chat-view-store.js";
export { useTranscriptDisclosureStore } from "./transcript-disclosure-store.js";
export {
  TRAJECTORY_DURATION_STORAGE_KEY,
  useTrajectoryDurationStore,
} from "./trajectory-duration-store.js";
export {
  TRAJECTORY_JSON_WRAPPING_STORAGE_KEY,
  useTrajectoryJsonWrappingStore,
} from "./trajectory-json-wrapping-store.js";
export {
  RIGHT_RAIL_TABS,
  clearRightRailTabRequest,
  consumeRightRailTabRequest,
  requestRightRailTab,
  useRightRailRequestStore,
} from "./right-rail-request.js";
export type { RightRailTabId, RightRailTabRequest } from "./right-rail-request.js";
export {
  RAIL_LAYOUT_SESSION_CAP,
  RAIL_LAYOUT_STORAGE_PREFIX,
  railActiveTabOf,
  useRailLayoutStore,
} from "./rail-layout-store.js";
export type { RailLayout } from "./rail-layout-store.js";
