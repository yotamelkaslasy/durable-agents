import { realpathSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import type { SessionStorageConfig } from "./session-config.js";
import {
  SessionJournalStorage,
  type SessionStorageContext,
  type SessionStorageOpenOptions,
} from "./session-journal.js";

/**
 * Create the data directory and keep it private to this user, even when it
 * already existed with a wider mode. Returns the canonical path the jail uses
 * as a negative root.
 */
export async function prepareDataDirectory(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700).catch(() => {});
  try {
    return realpathSync(directory);
  } catch {
    return directory;
  }
}

/**
 * Open the reference-shaped session store. The caller claims the data-directory lock
 * first and opens the harness after this; this function does not call
 * `Harness.open`.
 */
export function openSessionStorage(
  config: SessionStorageConfig,
  context: SessionStorageContext,
  options?: SessionStorageOpenOptions,
): Promise<SessionJournalStorage> {
  return SessionJournalStorage.open(config, context, options);
}
