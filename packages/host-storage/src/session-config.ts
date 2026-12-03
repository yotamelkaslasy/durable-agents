import { join } from "node:path";
import type { JournalCompression } from "./session-layout.js";
import { SESSIONS_DIR_NAME } from "./session-layout.js";

/** Environment switch for the store encoding; the config seam's outer layer. */
export const SESSION_COMPRESSION_ENV = "DURABLE_AGENTS_SESSION_COMPRESSION";

/** Default list parallelism, matching the reference's listConcurrency default. */
export const DEFAULT_LIST_CONCURRENCY = 3;

/** The reference's default physical encoding. */
export const DEFAULT_SESSION_COMPRESSION: JournalCompression = "zstd";

/**
 * The persistence config seam: the deployment supplies the root (the store's
 * boundary), the encoding and the listing parallelism. The defaults match the
 * reference harness; only `root` is required.
 */
export interface SessionStorageConfig {
  readonly root: string;
  readonly compression: JournalCompression;
  readonly listConcurrency: number;
}

export interface SessionStorageConfigOverrides {
  readonly root?: string;
  readonly compression?: JournalCompression;
  readonly listConcurrency?: number;
}

/** Parse one compression value; empty means unset. Anything else is a configuration error. */
export function parseCompression(value: string | undefined): JournalCompression {
  if (value === undefined || value.trim().length === 0) return DEFAULT_SESSION_COMPRESSION;
  const normalized = value.trim();
  if (normalized === "zstd" || normalized === "none") return normalized;
  throw new Error(`${SESSION_COMPRESSION_ENV} must be "zstd" or "none", got "${value}"`);
}

/** Resolve the typed config from the deployment boundary (data dir), env and explicit overrides. */
export function sessionStorageConfig(
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
  overrides: SessionStorageConfigOverrides = {},
): SessionStorageConfig {
  const compression =
    overrides.compression ?? parseCompression(env[SESSION_COMPRESSION_ENV] ?? undefined);
  const listConcurrency = overrides.listConcurrency ?? DEFAULT_LIST_CONCURRENCY;
  if (!Number.isSafeInteger(listConcurrency) || listConcurrency < 1) {
    throw new Error(
      `session storage listConcurrency must be a positive integer, got ${listConcurrency}`,
    );
  }
  return {
    root: overrides.root ?? join(dataDir, SESSIONS_DIR_NAME),
    compression,
    listConcurrency,
  };
}
