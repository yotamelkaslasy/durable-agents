/**
 * The host's file-reference discovery provider: path-only `@` candidates for one
 * session's fixed workspace root. The seam is the wire's `fileReferences` method
 * (`packages/contracts/src/wire/index.ts`); selecting a candidate never reads the
 * file, so a picked path stays ordinary prompt text.
 */
export {
  WorkspaceFileSearch,
  createWorkspaceFileSearch,
  type FileSearchConfig,
  type FileSearchOptions,
} from "./search.js";

export { createSessionFileReferenceCache } from "./session-cache.js";
export type {
  SessionFileReferenceCache,
  SessionFileReferenceCacheOptions,
  SessionFileSearchRoot,
} from "./session-cache.js";
