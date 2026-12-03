import { join } from "node:path";

/** File the backend recorder owns under the data directory. */
export const TELEMETRY_DATABASE_NAME = "telemetry.sqlite";

/** The telemetry database's absolute path inside one data directory. */
export function telemetryDatabasePath(directory: string): string {
  return join(directory, TELEMETRY_DATABASE_NAME);
}
