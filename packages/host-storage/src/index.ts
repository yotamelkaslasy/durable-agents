export { dataDir } from "./data-dir.js";
export { acquireDataDirLock, DataDirBusyError, DATA_DIR_LOCK_FILE_NAME } from "./data-dir-lock.js";
export type { DataDirLock } from "./data-dir-lock.js";
export { removeDataDirectoryEntries, DataDirectoryResetError } from "./data-dir-reset.js";
export type { DataDirectoryResetReport } from "./data-dir-reset.js";
export { openSessionStorage, prepareDataDirectory } from "./open.js";
export {
  JournalRangeError,
  compressZstdFrame,
  decompressZstdFrames,
  inspectZstdFrames,
  readJournalRanges,
  scanJournalRanges,
} from "./zstd-frames.js";
export type {
  JournalRange,
  JournalRangeCode,
  JournalRangeOptions,
  JournalRangeScanItem,
  JournalUnitRef,
  ZstdFrameScan,
} from "./zstd-frames.js";
export {
  sessionStorageConfig,
  parseCompression,
  SESSION_COMPRESSION_ENV,
  DEFAULT_LIST_CONCURRENCY,
  DEFAULT_SESSION_COMPRESSION,
} from "./session-config.js";
export type { SessionStorageConfig, SessionStorageConfigOverrides } from "./session-config.js";
export {
  SESSIONS_DIR_NAME,
  NO_CWD_PROJECT_KEY,
  DELETED_SESSIONS_FILE_NAME,
  DELETED_SESSIONS_FORMAT,
  ZSTD_JOURNAL_FILE_NAME,
  PLAIN_JOURNAL_FILE_NAME,
  JOURNAL_FORMAT_VERSION,
  projectKey,
  projectDir,
  sessionDir,
  journalFileName,
  journalPath,
  parseJournalFileName,
  encodeSegment,
} from "./session-layout.js";
export type { JournalCompression, JournalFileName } from "./session-layout.js";
export {
  SessionJournalStorage,
  UnsupportedSessionLayoutError,
  MixedSessionEncodingError,
  SessionJournalCorruptionError,
  SessionJournalUnsupportedError,
  SessionJournalAppendError,
  SessionJournalRecoveryError,
  SessionJournalSyncError,
  UnknownStoredSessionError,
  SessionDeleteBlockedError,
  parseJournalLine,
  probeJournalDirectory,
  readSessionTombstones,
} from "./session-journal.js";
export {
  inspectJournalFile,
  inspectStore,
  readJournalContents,
  SessionStoreInspectionError,
} from "./inspect.js";
export type {
  InspectStoreOptions,
  JournalContents,
  JournalFailure,
  JournalInspection,
  JournalTornTail,
  JournalVerdict,
  StoreInspection,
} from "./inspect.js";
export {
  planSessionRepair,
  repairSession,
  salvageSession,
  SessionsRepairError,
} from "./session-repair.js";
export type {
  RepairPlan,
  RepairReport,
  RepairSessionOptions,
  SalvageReport,
  SalvageSessionOptions,
  SessionsRepairFailure,
} from "./session-repair.js";
export { entrySearchText, SessionLogSearch } from "./session-search.js";
export type { SessionLogSearchHit } from "./session-search.js";
export type {
  SessionDeleteBlocker,
  SessionHeaderRecord,
  SessionJournalRefusal,
  SessionJournalRefusalKind,
  SessionRegistration,
  SessionStorageContext,
  SessionStorageOpenOptions,
  StorageAdmissionRead,
  StorageTrustSnapshot,
  JournalRecord,
  SessionTombstones,
} from "./session-journal.js";

export {
  CacheOperationalError,
  MemoryReplayEngine,
  cacheOperationalFailure,
  sqliteErrcode,
  CACHE_CAUSE_LIMIT,
  CACHE_PATH_MAX_CHARS,
  CACHE_REASON_MAX_CHARS,
} from "./replay-engine.js";
export type {
  CacheCause,
  CacheCode,
  CacheDiagnostic,
  CacheEvent,
  CacheOutcome,
  ReadPort,
  ReplayContext,
  ReplayEngine,
  ReplayPhase,
  StageResult,
} from "./replay-engine.js";
