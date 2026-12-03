import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir } from "@durable-agents/host-storage";
import { errorMessage } from "@durable-agents/shared";
import { telemetryDatabasePath } from "../database.js";
import { TelemetryDatabaseError } from "./errors.js";
import type { TelemetryReaderOptions } from "./types.js";

/** Tables Chord's SQLite telemetry recorder writes; a file without both is not a telemetry store. */
const REQUIRED_TABLES = ["telemetry_spans", "telemetry_metrics"] as const;

/** The table Chord's migration helper records the store's version in. */
const VERSION_TABLE = "telemetry_schema";

/** The store version this reader reads: version 2 keeps span times in whole microseconds. */
const STORE_VERSION = 2;

export function resolveDatabasePath(options: TelemetryReaderOptions): string {
  if (options.databasePath !== undefined) return resolve(options.databasePath);
  const directory =
    options.dataDirectory === undefined ? dataDir() : resolve(options.dataDirectory);
  return telemetryDatabasePath(directory);
}

export function openReadOnlyDatabase(databasePath: string): DatabaseSync {
  if (!existsSync(databasePath)) {
    throw new TelemetryDatabaseError(
      `no telemetry database at "${databasePath}" — start the backend once with telemetry enabled, or pass --db <path> / --data-dir <path>`,
    );
  }
  let database: DatabaseSync;
  try {
    database = new DatabaseSync(databasePath, { readOnly: true, timeout: 5000 });
  } catch (error) {
    throw new TelemetryDatabaseError(
      `cannot open telemetry database at "${databasePath}": ${errorMessage(error)}`,
      { cause: error },
    );
  }
  try {
    assertTelemetryStore(database, databasePath);
  } catch (error) {
    database.close();
    throw error;
  }
  return database;
}

/**
 * The file holds a store of the version this reader reads, or the error names why not: a
 * foreign file misses the recorder's tables, a version 1 file needs the recorder's in-place
 * migration, and a newer file needs a newer reader.
 */
function assertTelemetryStore(database: DatabaseSync, databasePath: string): void {
  const tables = readTables(database);
  assertTelemetryTables(databasePath, tables);
  assertStoreVersion(database, databasePath, tables);
}

function readTables(database: DatabaseSync): Set<string> {
  const rows = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return new Set(
    rows.flatMap((row) => {
      const name: unknown = row["name"];
      return typeof name === "string" ? [name] : [];
    }),
  );
}

function assertTelemetryTables(databasePath: string, tables: ReadonlySet<string>): void {
  const missing = REQUIRED_TABLES.filter((table) => !tables.has(table));
  if (missing.length > 0) {
    throw new TelemetryDatabaseError(
      `not a telemetry database: "${databasePath}" is missing ${missing.join(", ")} — expected the tables the backend recorder migrates`,
    );
  }
}

function assertStoreVersion(
  database: DatabaseSync,
  databasePath: string,
  tables: ReadonlySet<string>,
): void {
  if (!tables.has(VERSION_TABLE)) {
    throw new TelemetryDatabaseError(
      `not a telemetry database: "${databasePath}" has no ${VERSION_TABLE} table — expected store version ${STORE_VERSION}`,
    );
  }
  const row = database.prepare(`SELECT version FROM ${VERSION_TABLE} WHERE singleton = 1`).get();
  const version: unknown = row?.["version"];
  if (typeof version !== "number" || !Number.isSafeInteger(version)) {
    throw new TelemetryDatabaseError(
      `corrupt telemetry database: "${databasePath}" has no readable store version in ${VERSION_TABLE} — expected version ${STORE_VERSION}`,
    );
  }
  if (version === STORE_VERSION) return;
  if (version > STORE_VERSION) {
    throw new TelemetryDatabaseError(
      `telemetry database "${databasePath}" is store version ${version}, newer than this reader's ${STORE_VERSION} — update durable-agents to read it`,
    );
  }
  throw new TelemetryDatabaseError(
    `telemetry database "${databasePath}" is store version ${version}, not ${STORE_VERSION}: open the backend once with telemetry enabled to migrate it in place to microsecond span times`,
  );
}
