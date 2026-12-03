import { mkdir, rename, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { errorMessage } from "@durable-agents/shared";
import type { SkillSource, SkillSummary } from "./definition.js";
import { discoverSkills, skillRoots, type SkillRoot } from "./discovery.js";
import {
  archiveDirectoryPath,
  nextSkillState,
  readSkillUsage,
  reconcileSkillUsage,
  writeSkillUsage,
  type SkillState,
  type SkillUsageDocument,
  type SkillUsageEntry,
} from "./usage.js";
import type { SkillWritePolicy } from "./write.js";

/**
 * The deterministic half of the curator: one pass over the catalog that moves a skill
 * `active → stale → archived` on an injected clock, plus the operator verbs that pin,
 * lock and restore. No model is involved and nothing is ever deleted.
 *
 * An archive is a move only inside the host-owned root: `<dataDir>/skills/<name>/`
 * becomes `<dataDir>/skills/.archive/<name>/` and one restore puts it back. A skill in
 * the user or project root is never moved — the sidecar records `state: archived` and
 * the files stay where the user put them, the same policy the write seam enforces.
 */

export interface SkillCuratorOptions {
  /** The same root policy the write seam uses; `cwd` selects the project root. */
  readonly policy: SkillWritePolicy;
  /** The injected clock. Defaults to the wall clock. */
  readonly now?: Date;
  /** Report what would change without writing the sidecar or moving a directory. */
  readonly dryRun?: boolean;
  /** Authoring-only warning sink; never model-visible. */
  readonly onWarning?: (message: string) => void;
}

/** One skill's place in the pass. */
export interface SkillCuratorEntry {
  readonly name: string;
  readonly source: SkillSource;
  readonly previous: SkillState;
  readonly state: SkillState;
  /** True when this pass moved the skill's directory into the archive. */
  readonly moved: boolean;
  /** Why the pass left the entry alone, when it did. */
  readonly note?: string;
}

export interface SkillCuratorReport {
  /** The data-directory skills root the sidecar and archive live under. */
  readonly root: string;
  readonly dryRun: boolean;
  readonly at: string;
  readonly entries: readonly SkillCuratorEntry[];
  /** How many catalog skills now read `stale`. */
  readonly stale: number;
  /** How many catalog skills now read `archived`. */
  readonly archived: number;
}

/** One resolved catalog row, trimmed to what the curator needs. */
interface CatalogSkill {
  readonly name: string;
  readonly source: SkillSource;
  /** The bundle directory, or the flat `.md` file. */
  readonly path: string;
  readonly bundled: boolean;
}

function rootsOf(policy: SkillWritePolicy): readonly SkillRoot[] {
  return skillRoots({
    dataDir: policy.dataDir,
    ...(policy.cwd === undefined ? {} : { cwd: policy.cwd }),
    ...(policy.dataDirSkillsDir === undefined ? {} : { dataDirSkillsDir: policy.dataDirSkillsDir }),
    ...(policy.userAgentsHome === undefined ? {} : { userAgentsHome: policy.userAgentsHome }),
  });
}

function dataRootOf(policy: SkillWritePolicy): string {
  const root = rootsOf(policy).find((candidate) => candidate.source === "user-data");
  if (root === undefined) throw new Error("the skill root policy has no data-directory root");
  return root.path;
}

function catalogOf(skills: readonly SkillSummary[]): CatalogSkill[] {
  return skills.flatMap((skill) => {
    if (skill.path === undefined) return [];
    const base = skill.resourceBase;
    const bundled =
      base?.kind === "directory" && base.path !== undefined && base.path !== skill.path;
    return [
      {
        name: skill.name,
        source: skill.source,
        path: bundled && base?.kind === "directory" ? base.path : skill.path,
        bundled,
      },
    ];
  });
}

/** The path one archived copy occupies inside `.archive`. */
function archivePathOf(skillsRoot: string, name: string, bundled: boolean): string {
  return join(archiveDirectoryPath(skillsRoot), bundled ? name : name + ".md");
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Run one deterministic pass. A per-entry failure (a directory that cannot move, a
 * name already in the archive) is reported and contained: the rest of the library
 * still gets its transition, and the sidecar is still written for the entries that
 * moved.
 */
export async function runSkillCurator(options: SkillCuratorOptions): Promise<SkillCuratorReport> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun === true;
  const warn = options.onWarning ?? ((): void => {});
  const roots = rootsOf(options.policy);
  const skillsRoot = dataRootOf(options.policy);
  const observed = await discoverSkills({ roots, onWarning: warn });
  const document = await readSkillUsage(skillsRoot, now);
  const reconciled = reconcileSkillUsage(
    document,
    observed.skills.map((skill) => skill.name),
    now,
  );
  const entries: SkillCuratorEntry[] = [];
  for (const skill of catalogOf(observed.skills)) {
    const entry = reconciled[skill.name];
    if (entry === undefined) continue;
    const next = nextSkillState(entry, now);
    if (next === entry.state) {
      entries.push({
        name: skill.name,
        source: skill.source,
        previous: entry.state,
        state: entry.state,
        moved: false,
        ...(entry.pinned ? { note: "pinned" } : entry.locked ? { note: "locked" } : {}),
      });
      continue;
    }
    if (next === "archived" && skill.source === "user-data" && !dryRun) {
      const outcome = await archiveOne(skill, skillsRoot, warn);
      // A refused move leaves the entry stale so the next pass retries it; claiming
      // `archived` here would hide a skill the catalog still lists.
      const state: SkillState = outcome.moved ? "archived" : "stale";
      reconciled[skill.name] = { ...entry, state };
      entries.push({
        name: skill.name,
        source: skill.source,
        previous: entry.state,
        state,
        moved: outcome.moved,
        ...(outcome.note === undefined ? {} : { note: outcome.note }),
      });
      continue;
    }
    reconciled[skill.name] = { ...entry, state: next };
    entries.push({
      name: skill.name,
      source: skill.source,
      previous: entry.state,
      state: next,
      moved: false,
      ...(entry.pinned ? { note: "pinned" } : entry.locked ? { note: "locked" } : {}),
      ...(next === "archived" && skill.source !== "user-data"
        ? { note: "the file stays in its own root" }
        : {}),
    });
  }
  if (!dryRun) await writeSkillUsage(skillsRoot, reconciled, now);
  return {
    root: skillsRoot,
    dryRun,
    at: now.toISOString(),
    entries,
    stale: entries.filter((entry) => entry.state === "stale").length,
    archived: entries.filter((entry) => entry.state === "archived").length,
  };
}

/**
 * Move one host-owned skill into `.archive`. A name already in the archive is refused
 * with a note instead of overwriting the earlier copy.
 */
async function archiveOne(
  skill: CatalogSkill,
  skillsRoot: string,
  warn: (message: string) => void,
): Promise<{ readonly moved: boolean; readonly note?: string }> {
  const target = archivePathOf(skillsRoot, skill.name, skill.bundled);
  if (await exists(target)) {
    const note = "the archive already holds " + target;
    warn('skill "' + skill.name + '" was not archived: ' + note);
    return { moved: false, note };
  }
  try {
    await mkdir(archiveDirectoryPath(skillsRoot), { recursive: true });
    await rename(skill.path, target);
    return { moved: true };
  } catch (error) {
    const note = "the archive move failed: " + errorMessage(error);
    warn('skill "' + skill.name + '" was not archived: ' + note);
    return { moved: false, note };
  }
}

/** One operator verb's result. */
export interface SkillFlagReport {
  readonly name: string;
  readonly entry: SkillUsageEntry;
}

/** Set `pinned` or `locked` on one recorded skill; unknown names are refused. */
export async function setSkillUsageFlag(
  policy: SkillWritePolicy,
  name: string,
  flag: "pinned" | "locked",
  value: boolean,
  now: Date = new Date(),
): Promise<SkillFlagReport> {
  const skillsRoot = dataRootOf(policy);
  const document = await readSkillUsage(skillsRoot, now);
  const entry = document.skills[name];
  if (entry === undefined) {
    throw new Error('skill "' + name + '" has no usage entry; run "pnpm skills curator" first');
  }
  const next: SkillUsageEntry = { ...entry, [flag]: value };
  await writeSkillUsage(skillsRoot, { ...document.skills, [name]: next }, now);
  return { name, entry: next };
}

/** One restore's result: whether files moved back, and where they are. */
export interface SkillRestoreReport {
  readonly name: string;
  readonly moved: boolean;
  readonly path: string;
}

/**
 * Restore one archived skill: a host-owned copy moves back out of `.archive`, and any
 * other entry simply returns to `active` with a fresh activity timestamp, so the next
 * pass does not archive it again immediately.
 */
export async function restoreArchivedSkill(
  policy: SkillWritePolicy,
  name: string,
  now: Date = new Date(),
): Promise<SkillRestoreReport> {
  if (name.length === 0 || isAbsolute(name) || name.includes("/") || name.includes("\\")) {
    throw new Error('invalid skill name "' + name + '"');
  }
  const skillsRoot = dataRootOf(policy);
  const document = await readSkillUsage(skillsRoot, now);
  const entry = document.skills[name];
  const archiveRoot = archiveDirectoryPath(skillsRoot);
  const bundledPath = join(archiveRoot, name);
  const flatPath = join(archiveRoot, name + ".md");
  const bundled = await exists(bundledPath);
  const flat = !bundled && (await exists(flatPath));
  let moved = false;
  let path = skillsRoot;
  if (bundled || flat) {
    const source = bundled ? bundledPath : flatPath;
    const target = join(skillsRoot, bundled ? name : name + ".md");
    if (await exists(target)) {
      throw new Error("cannot restore " + name + ": " + target + " already exists");
    }
    await rename(source, target);
    moved = true;
    path = target;
  } else if (entry === undefined) {
    throw new Error('skill "' + name + '" is neither archived nor recorded');
  }
  const previous: SkillUsageEntry = entry ?? {
    useCount: 0,
    lastUsedAt: null,
    firstSeenAt: now.toISOString(),
    pinned: false,
    locked: false,
    state: "active",
  };
  const next: SkillUsageEntry = { ...previous, state: "active", lastUsedAt: now.toISOString() };
  await writeSkillUsage(skillsRoot, { ...document.skills, [name]: next }, now);
  return { name, moved, path };
}

/** The sidecar plus the root it lives under, for the CLI's list verb. */
export async function readSkillLibrary(
  policy: SkillWritePolicy,
  now: Date = new Date(),
): Promise<{ readonly root: string; readonly document: SkillUsageDocument }> {
  const root = dataRootOf(policy);
  return { root, document: await readSkillUsage(root, now) };
}
