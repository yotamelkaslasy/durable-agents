import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * The usage sidecar behind the deterministic curator: one JSON document under the
 * resolved data-directory skills root, one entry per skill name. It records what the
 * files cannot — how often a skill was loaded and when it was last used — plus the
 * three operator flags the curator honours (`pinned`, `locked`) and the derived
 * `state`. A malformed sidecar is rebuilt from the catalog rather than treated as a
 * fatal error: losing usage counts must never stop a host from opening.
 */

/** The sidecar file name, inside the data-directory skills root. */
const SKILL_USAGE_FILE = ".usage.json";

/** The archive directory name, inside the data-directory skills root. */
const SKILL_ARCHIVE_DIRECTORY = ".archive";

/** Days of disuse before a skill is marked stale. */
export const SKILL_STALE_AFTER_DAYS = 14;

/** Days of disuse before a host-owned skill is moved to the archive. */
export const SKILL_ARCHIVE_AFTER_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** One skill's lifecycle state. */
export type SkillState = "active" | "stale" | "archived";

/** One sidecar entry. Dates are ISO strings so the file stays readable. */
export interface SkillUsageEntry {
  useCount: number;
  lastUsedAt: string | null;
  firstSeenAt: string;
  pinned: boolean;
  locked: boolean;
  state: SkillState;
}

/** The sidecar document. */
export interface SkillUsageDocument {
  readonly version: 1;
  /** ISO timestamp of the last write; informational. */
  readonly updatedAt: string;
  readonly skills: Record<string, SkillUsageEntry>;
}

/** The recorder the `skill` tool calls after a successful model-initiated load. */
export interface SkillUsageRecorder {
  /** Count one model-initiated load. Catalog renders and user invocation never call this. */
  recordUse(name: string): Promise<void>;
}

/** A human-readable one-line state, used by the CLI's list verb. */
export interface SkillUsageRow extends SkillUsageEntry {
  readonly name: string;
}

export function usageFilePath(skillsRoot: string): string {
  return join(skillsRoot, SKILL_USAGE_FILE);
}

export function archiveDirectoryPath(skillsRoot: string): string {
  return join(skillsRoot, SKILL_ARCHIVE_DIRECTORY);
}

function emptyDocument(now: Date): SkillUsageDocument {
  return { version: 1, updatedAt: now.toISOString(), skills: {} };
}

function isoOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

function parseState(value: unknown): SkillState | undefined {
  return value === "active" || value === "stale" || value === "archived" ? value : undefined;
}

function parseEntry(value: unknown): SkillUsageEntry | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const firstSeenAt = isoOrUndefined(record["firstSeenAt"]);
  if (firstSeenAt === undefined) return undefined;
  const useCount =
    typeof record["useCount"] === "number" &&
    Number.isFinite(record["useCount"]) &&
    record["useCount"] >= 0
      ? Math.floor(record["useCount"])
      : 0;
  return {
    useCount,
    lastUsedAt: isoOrUndefined(record["lastUsedAt"]) ?? null,
    firstSeenAt,
    pinned: record["pinned"] === true,
    locked: record["locked"] === true,
    state: parseState(record["state"]) ?? "active",
  };
}

/**
 * Read one sidecar. A missing file is an empty document; an unreadable or malformed
 * one is also empty, so the next write rebuilds it instead of failing the caller.
 */
export async function readSkillUsage(
  skillsRoot: string,
  now: Date = new Date(),
): Promise<SkillUsageDocument> {
  let raw: string;
  try {
    raw = await readFile(usageFilePath(skillsRoot), "utf8");
  } catch {
    return emptyDocument(now);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyDocument(now);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return emptyDocument(now);
  }
  const record = parsed as Record<string, unknown>;
  const skillsRecord = record["skills"];
  if (typeof skillsRecord !== "object" || skillsRecord === null || Array.isArray(skillsRecord)) {
    return emptyDocument(now);
  }
  const skills: Record<string, SkillUsageEntry> = {};
  for (const [name, value] of Object.entries(skillsRecord as Record<string, unknown>)) {
    const entry = parseEntry(value);
    if (entry !== undefined) skills[name] = entry;
  }
  return {
    version: 1,
    updatedAt: isoOrUndefined(record["updatedAt"]) ?? now.toISOString(),
    skills,
  };
}

/** Write one sidecar atomically: a sibling temp file, then a rename. */
export async function writeSkillUsage(
  skillsRoot: string,
  skills: Record<string, SkillUsageEntry>,
  now: Date = new Date(),
): Promise<void> {
  await mkdir(skillsRoot, { recursive: true });
  const document: SkillUsageDocument = {
    version: 1,
    updatedAt: now.toISOString(),
    skills,
  };
  const path = usageFilePath(skillsRoot);
  const temporary = path + ".tmp";
  await writeFile(temporary, JSON.stringify(document, null, 2) + "\n");
  await rename(temporary, path);
}

/** Add a missing entry for every discovered name, keeping each existing entry. */
export function reconcileSkillUsage(
  document: SkillUsageDocument,
  names: readonly string[],
  now: Date,
): Record<string, SkillUsageEntry> {
  const skills: Record<string, SkillUsageEntry> = { ...document.skills };
  for (const name of names) {
    if (skills[name] !== undefined) continue;
    skills[name] = {
      useCount: 0,
      lastUsedAt: null,
      firstSeenAt: now.toISOString(),
      pinned: false,
      locked: false,
      state: "active",
    };
  }
  return skills;
}

/** The activity timestamp an idle interval is measured from. */
function lastActivityOf(entry: SkillUsageEntry): number {
  return Date.parse(entry.lastUsedAt ?? entry.firstSeenAt);
}

/**
 * The deterministic transition: pinned and locked entries never move (a lock is a
 * host-owned guard, and a curator that archives through it makes the lock a lie), a
 * skill younger than the stale window is never archived (the never-used grace floor),
 * `stale` at 14 idle days and `archived` at 30.
 */
export function nextSkillState(entry: SkillUsageEntry, now: Date): SkillState {
  if (entry.pinned || entry.locked) return entry.state;
  const nowMs = now.getTime();
  const firstSeenMs = Date.parse(entry.firstSeenAt);
  const idleDays = (nowMs - lastActivityOf(entry)) / DAY_MS;
  const ageDays = (nowMs - firstSeenMs) / DAY_MS;
  if (idleDays >= SKILL_ARCHIVE_AFTER_DAYS && ageDays >= SKILL_STALE_AFTER_DAYS) return "archived";
  if (idleDays >= SKILL_STALE_AFTER_DAYS) return "stale";
  return "active";
}

/**
 * Count one model-initiated load. The caller is the `skill` tool; a catalog render, the
 * `/name` user invocation and the preview dialog all read the body through `get()` and
 * must never land here.
 */
export async function recordSkillUse(
  skillsRoot: string,
  name: string,
  now: Date = new Date(),
): Promise<void> {
  const document = await readSkillUsage(skillsRoot, now);
  const entry = document.skills[name];
  const next: SkillUsageEntry =
    entry === undefined
      ? {
          useCount: 1,
          lastUsedAt: now.toISOString(),
          firstSeenAt: now.toISOString(),
          pinned: false,
          locked: false,
          state: "active",
        }
      : {
          ...entry,
          useCount: entry.useCount + 1,
          lastUsedAt: now.toISOString(),
        };
  await writeSkillUsage(skillsRoot, { ...document.skills, [name]: next }, now);
}

/** The entries as rows, name-sorted, for the CLI's list verb. */
export function usageRows(document: SkillUsageDocument): SkillUsageRow[] {
  return Object.entries(document.skills)
    .map(([name, entry]) => ({ name, ...entry }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}
