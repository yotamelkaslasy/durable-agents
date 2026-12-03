import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SESSIONS_DIR_NAME } from "@durable-agents/host-storage";
import { SETTINGS_FILE_NAME } from "../host-settings.js";
import { ARTIFACT_DIR_NAME } from "../open/settings.js";
import { TELEMETRY_DATABASE_NAME } from "../telemetry/database.js";

/** One disposable data directory with every entry a reset knows about, plus an operator file. */
export interface ResetFixture {
  readonly directory: string;
  readonly settingsPath: string;
  readonly sessionsPath: string;
  readonly artifactsPath: string;
  readonly telemetryPath: string;
  /** A file the host does not own; a reset must leave it alone. */
  readonly operatorPath: string;
}

/** Create the fixture under the OS temp directory; the caller removes the directory. */
export async function createResetFixture(): Promise<ResetFixture> {
  const directory = await mkdtemp(join(tmpdir(), "durable-agents-reset-"));
  const settingsPath = join(directory, SETTINGS_FILE_NAME);
  await writeFile(settingsPath, "{}\n", "utf8");
  const sessionsPath = join(directory, SESSIONS_DIR_NAME);
  const sessionPath = join(sessionsPath, "--project--", "session-1");
  await mkdir(sessionPath, { recursive: true });
  await writeFile(join(sessionPath, "session.v1.jsonl"), "journal\n", "utf8");
  const artifactsPath = join(directory, ARTIFACT_DIR_NAME, "0b918943df09");
  await mkdir(artifactsPath, { recursive: true });
  await writeFile(join(artifactsPath, "f3c38fbfaec22b3f"), "artifact\n", "utf8");
  const telemetryPath = join(directory, TELEMETRY_DATABASE_NAME);
  await writeFile(telemetryPath, "db\n", "utf8");
  await writeFile(`${telemetryPath}-wal`, "wal\n", "utf8");
  await writeFile(`${telemetryPath}-shm`, "shm\n", "utf8");
  const operatorPath = join(directory, "operator-notes.txt");
  await writeFile(operatorPath, "keep\n", "utf8");
  // User-owned entries the host never writes: a discovered skill and the global instruction file.
  const skillPath = join(directory, "skills", "example");
  await mkdir(skillPath, { recursive: true });
  await writeFile(join(skillPath, "SKILL.md"), "---\nname: example\n---\n", "utf8");
  await writeFile(join(directory, "AGENTS.md"), "# Global instructions\n", "utf8");
  return { directory, settingsPath, sessionsPath, artifactsPath, telemetryPath, operatorPath };
}
