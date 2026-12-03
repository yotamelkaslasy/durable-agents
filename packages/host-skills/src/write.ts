import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, posix, sep } from "node:path";
import { errorMessage } from "@durable-agents/shared";
import { stringify as stringifyYaml } from "yaml";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  type SkillLookupOptions,
  type SkillSource,
} from "./definition.js";
import { discoverSkills, skillRoots, type SkillRoot } from "./discovery.js";
import { parseSkillFrontmatter } from "./frontmatter.js";
import { isSkillName } from "./render.js";
import { readSkillUsage } from "./usage.js";

/**
 * The write side of the skill library: one operations array applied over the
 * resolved roots, validated before anything is written and rolled back as a whole
 * on failure. The caller never chooses a root — the policy carries the three roots,
 * and this module decides which of them an action may touch:
 *
 * - `create` always lands in the data-directory root (rank 300).
 * - `patch`, `write_file`, `remove_file` and `delete` edit a skill where it already
 *   lives. A skill in the project root (`<cwd>/.agents/skills`) is refused unless the
 *   policy opts in per write; `delete` never touches the project root.
 *
 * Every mutation is serialized process-wide: two writes that race the same name see
 * one another, so `create` can never land twice.
 */

/** The directory names a skill's supporting files live under. */
const SKILL_SUPPORT_DIRECTORIES = ["references", "scripts", "templates"] as const;

/** The per-call write policy. `cwd` selects the project root; omitting it drops that tier. */
export interface SkillWritePolicy {
  /** The host's data directory; the default data-directory root is its skills/ child. */
  readonly dataDir: string;
  /** Overrides the data-directory skills root, as discovery does. */
  readonly dataDirSkillsDir?: string;
  /** Overrides the user-agents home; the root is its skills/ child (default ~/.agents). */
  readonly userAgentsHome?: string;
  /** The session cwd whose `.agents/skills` root the policy resolves. */
  readonly cwd?: string;
  /**
   * The per-write opt-in for the project root. Absent or false refuses every write
   * there; `delete` is refused there regardless.
   */
  readonly allowProjectWrites?: boolean;
}

/** One supporting file inside a created skill directory. */
interface SkillFileInput {
  /** Path relative to the skill directory, under references/, scripts/ or templates/. */
  readonly path: string;
  readonly content: string;
}

/** One `create`: the validated identity fields plus the body and its files. */
interface SkillCreateOperation {
  readonly action: "create";
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly whenToUse?: string;
  readonly disableModelInvocation?: boolean;
  readonly userInvocable?: boolean;
  readonly files?: readonly SkillFileInput[];
}

/** A targeted edit of SKILL.md. The old text must occur exactly once. */
interface SkillPatchReplaceOperation {
  readonly action: "patch";
  readonly name: string;
  readonly oldString: string;
  readonly newString: string;
}

/** A whole-file replacement of SKILL.md; last resort, because it drops every other edit. */
interface SkillPatchContentOperation {
  readonly action: "patch";
  readonly name: string;
  readonly content: string;
}

/** Write one supporting file, relative to the skill's own directory. */
interface SkillWriteFileOperation {
  readonly action: "write_file";
  readonly name: string;
  readonly filePath: string;
  readonly fileContent: string;
}

/** Remove one supporting file from the skill's own directory. */
interface SkillRemoveFileOperation {
  readonly action: "remove_file";
  readonly name: string;
  readonly filePath: string;
}

/** Remove a skill from one of the two user roots. */
interface SkillDeleteOperation {
  readonly action: "delete";
  readonly name: string;
}

/** The closed operation union the tool's schema mirrors. */
export type SkillOperation =
  | SkillCreateOperation
  | SkillPatchReplaceOperation
  | SkillPatchContentOperation
  | SkillWriteFileOperation
  | SkillRemoveFileOperation
  | SkillDeleteOperation;

/** One applied action, named so a result can report every touched skill. */
export interface SkillWriteOutcome {
  readonly action: SkillOperation["action"];
  readonly name: string;
  /** The skill file written, or the directory removed. */
  readonly path: string;
  readonly source: SkillSource;
}

export interface SkillWriteResult {
  readonly outcomes: readonly SkillWriteOutcome[];
}

/** The write seam one provider exposes; the tool is installed only over it. */
export interface SkillWriter {
  apply(
    operations: readonly SkillOperation[],
    options?: SkillLookupOptions,
  ): Promise<SkillWriteResult>;
}

/** The stable codes a refused write carries. */
export type SkillWriteErrorCode =
  | "invalid_operation"
  | "invalid_name"
  | "invalid_description"
  | "invalid_body"
  | "invalid_file_path"
  | "invalid_skill_file"
  | "unknown_skill"
  | "skill_exists"
  | "read_only_root"
  | "skill_locked"
  | "patch_not_found"
  | "patch_not_unique"
  | "file_not_found"
  | "rollback_failed";

/** A refused write: typed, stable-coded, and naming the skill or path at fault. */
export class SkillWriteError extends Error {
  readonly code: SkillWriteErrorCode;
  readonly skill: string | undefined;
  readonly path: string | undefined;

  constructor(
    code: SkillWriteErrorCode,
    message: string,
    options: { readonly skill?: string; readonly path?: string; readonly cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "SkillWriteError";
    this.code = code;
    this.skill = options.skill;
    this.path = options.path;
  }
}

interface ResolvedSkill {
  readonly summary: {
    readonly name: string;
    readonly path?: string;
    readonly description: string;
    readonly source: SkillSource;
  };
  readonly root: SkillRoot;
  /** The SKILL.md path discovery resolved. */
  readonly file: string;
  /** The bundle directory, or the root for a flat `.md` skill. */
  readonly directory: string;
  readonly bundled: boolean;
}

function isInside(rootPath: string, target: string): boolean {
  if (target === rootPath) return true;
  return target.startsWith(rootPath.endsWith(sep) ? rootPath : rootPath + sep);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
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
  if (root === undefined) throw new SkillWriteError("invalid_operation", "no data-directory root");
  return root.path;
}

async function resolveSkill(
  policy: SkillWritePolicy,
  name: string,
): Promise<ResolvedSkill | undefined> {
  const roots = rootsOf(policy);
  const observed = await discoverSkills({ roots, onWarning: () => {} });
  const summary = observed.skills.find((skill) => skill.name === name);
  if (summary === undefined || summary.path === undefined) return undefined;
  const root = roots.find((candidate) => candidate.source === summary.source);
  if (root === undefined) return undefined;
  const base = summary.resourceBase;
  const bundled = base !== undefined && base.kind === "directory" && base.path !== summary.path;
  return {
    summary: {
      name: summary.name,
      path: summary.path,
      description: summary.description,
      source: summary.source,
    },
    root,
    file: summary.path,
    directory: bundled && base?.kind === "directory" ? base.path : root.path,
    bundled,
  };
}

/**
 * Refuse a root this action may not write. `create` never reaches here: it always
 * writes the data-directory root. Deleting is refused in the project root even with
 * the per-write opt-in, because the file belongs to the repository the user owns.
 */
function requireWritableRoot(
  policy: SkillWritePolicy,
  resolved: ResolvedSkill,
  action: SkillOperation["action"],
): void {
  if (resolved.root.source === "user-data" || resolved.root.source === "user-agents") return;
  if (action !== "delete" && policy.allowProjectWrites === true) return;
  throw new SkillWriteError(
    "read_only_root",
    'skill "' +
      resolved.summary.name +
      '" lives in the project root ' +
      resolved.root.path +
      ", which skill_manage does not write; move it to the user library or edit it in your own editor",
    { skill: resolved.summary.name, path: resolved.root.path },
  );
}

function requireName(name: string): void {
  if (!isSkillName(name)) {
    throw new SkillWriteError(
      "invalid_name",
      'invalid skill name "' +
        name +
        '"; a name is lowercase kebab-case (letters, digits and single hyphens)',
      { skill: name },
    );
  }
}

function collapsedDescription(description: string): string {
  return description.replace(/\s+/gu, " ").trim();
}

function requireDescription(name: string, description: string): string {
  const collapsed = collapsedDescription(description);
  if (collapsed.length === 0) {
    throw new SkillWriteError("invalid_description", "a skill needs a non-empty description", {
      skill: name,
    });
  }
  if (collapsed.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    throw new SkillWriteError(
      "invalid_description",
      "description is " +
        collapsed.length +
        " characters; the catalog cap is " +
        SKILL_DESCRIPTION_MAX_LENGTH,
      { skill: name },
    );
  }
  return collapsed;
}

function requireBody(name: string, body: string): string {
  const trimmed = body.trim();
  if (trimmed.length === 0) {
    throw new SkillWriteError("invalid_body", "a skill needs a non-empty instruction body", {
      skill: name,
    });
  }
  return trimmed;
}

/** Normalize one supporting-file path and refuse anything outside the three directories. */
function requireSupportPath(name: string, rawPath: string): string {
  if (rawPath.length === 0 || isAbsolute(rawPath)) {
    throw new SkillWriteError(
      "invalid_file_path",
      'file path "' + rawPath + '" must be relative to the skill directory',
      { skill: name, path: rawPath },
    );
  }
  const normalized = posix.normalize(rawPath.replaceAll("\\", "/"));
  if (normalized === "." || normalized.startsWith("../") || normalized === "..") {
    throw new SkillWriteError(
      "invalid_file_path",
      'file path "' + rawPath + '" escapes the skill directory',
      { skill: name, path: rawPath },
    );
  }
  const [first] = normalized.split("/");
  if (first === undefined || !(SKILL_SUPPORT_DIRECTORIES as readonly string[]).includes(first)) {
    throw new SkillWriteError(
      "invalid_file_path",
      'file path "' + rawPath + '" must start with ' + SKILL_SUPPORT_DIRECTORIES.join("/, ") + "/",
      { skill: name, path: rawPath },
    );
  }
  return normalized;
}

/** The nearest existing ancestor of a path, used to confine a not-yet-created file. */
async function nearestExistingAncestor(path: string): Promise<string> {
  let current = path;
  for (;;) {
    try {
      await lstat(current);
      return current;
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error;
      const parent = dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

/**
 * Resolve one supporting-file path inside a skill directory. The skill directory is
 * already realpath'd by discovery; the target's nearest existing ancestor must still
 * resolve inside it, and a target that is itself a symlink is refused so a write
 * never follows a link out of the tree.
 */
async function confinedTarget(
  name: string,
  directoryReal: string,
  relative: string,
): Promise<string> {
  const target = join(directoryReal, relative);
  if (!isInside(directoryReal, target)) {
    throw new SkillWriteError(
      "invalid_file_path",
      'file path "' + relative + '" escapes the skill directory',
      { skill: name, path: relative },
    );
  }
  const anchor = await nearestExistingAncestor(target);
  const anchorReal = await realpath(anchor);
  if (!isInside(directoryReal, anchorReal)) {
    throw new SkillWriteError(
      "invalid_file_path",
      'file path "' + relative + '" resolves outside the skill directory',
      { skill: name, path: relative },
    );
  }
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink()) {
      throw new SkillWriteError(
        "invalid_file_path",
        'file path "' + relative + '" is a symbolic link; skill_manage never follows one',
        { skill: name, path: relative },
      );
    }
    if (info.isDirectory()) {
      throw new SkillWriteError(
        "invalid_file_path",
        'file path "' + relative + '" is a directory, not a file',
        { skill: name, path: relative },
      );
    }
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  return target;
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

function composeSkillText(operation: SkillCreateOperation, description: string): string {
  const frontmatter: Record<string, unknown> = {
    name: operation.name,
    description,
  };
  const whenToUse = operation.whenToUse?.trim();
  if (whenToUse !== undefined && whenToUse.length > 0) frontmatter["whenToUse"] = whenToUse;
  if (operation.disableModelInvocation === true) frontmatter["disable-model-invocation"] = true;
  if (operation.userInvocable === false) frontmatter["user-invocable"] = false;
  const yaml = stringifyYaml(frontmatter).trimEnd();
  return "---\n" + yaml + "\n---\n\n" + requireBody(operation.name, operation.body) + "\n";
}

/** Parse a composed or edited SKILL.md and require it to still describe this skill. */
function requireParsedSkill(name: string, text: string, path: string): void {
  const parsed = parseSkillFrontmatter(text);
  if (!parsed.ok) {
    throw new SkillWriteError(
      "invalid_skill_file",
      "the skill file would no longer parse: " + parsed.reason,
      { skill: name, path },
    );
  }
  if (parsed.value.name !== name) {
    throw new SkillWriteError(
      "invalid_skill_file",
      'the skill file would be named "' + parsed.value.name + '" instead of "' + name + '"',
      { skill: name, path },
    );
  }
}

interface Journal {
  readonly undo: (() => Promise<void>)[];
}

/** Record how to put one path back the way the batch found it. */
async function snapshotFile(path: string, journal: Journal): Promise<Buffer | undefined> {
  let before: Buffer | undefined;
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      throw new SkillWriteError(
        "invalid_file_path",
        "refusing to write through symbolic link " + path,
        {
          path,
        },
      );
    }
    if (!info.isFile()) {
      throw new SkillWriteError("invalid_file_path", "not a regular file: " + path, { path });
    }
    before = await readFile(path);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  journal.undo.push(async () => {
    if (before === undefined) {
      await unlink(path).catch((error: unknown) => {
        if (!isErrno(error, "ENOENT")) throw error;
      });
      return;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, before);
  });
  return before;
}

/** Record how to recreate one directory tree the batch is about to delete. */
async function snapshotTree(directory: string, journal: Journal): Promise<void> {
  const files: { readonly path: string; readonly bytes: Buffer }[] = [];
  const visit = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isFile()) {
        files.push({ path, bytes: await readFile(path) });
      }
    }
  };
  await visit(directory);
  journal.undo.push(async () => {
    await mkdir(directory, { recursive: true });
    for (const file of files) {
      await mkdir(dirname(file.path), { recursive: true });
      await writeFile(file.path, file.bytes);
    }
  });
}

async function applyOne(
  policy: SkillWritePolicy,
  operation: SkillOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<SkillWriteOutcome> {
  switch (operation.action) {
    case "create":
      return createSkill(policy, operation, journal);
    case "patch":
      return patchSkill(policy, operation, journal, lockedNames);
    case "write_file":
      return writeSupportFile(policy, operation, journal, lockedNames);
    case "remove_file":
      return removeSupportFile(policy, operation, journal, lockedNames);
    case "delete":
      return deleteSkill(policy, operation, journal, lockedNames);
  }
}

async function createSkill(
  policy: SkillWritePolicy,
  operation: SkillCreateOperation,
  journal: Journal,
): Promise<SkillWriteOutcome> {
  const description = requireDescription(operation.name, operation.description);
  const existing = await resolveSkill(policy, operation.name);
  if (existing !== undefined) {
    throw new SkillWriteError(
      "skill_exists",
      'skill "' + operation.name + '" already exists in the ' + existing.summary.source + " root",
      { skill: operation.name, path: existing.root.path },
    );
  }
  const root = dataRootOf(policy);
  const directory = join(root, operation.name);
  let created = false;
  try {
    await stat(directory);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
    created = true;
  }
  if (created) {
    journal.undo.push(async () => {
      await rm(directory, { recursive: true, force: true });
    });
  }
  await mkdir(directory, { recursive: true });
  const directoryReal = await realpath(directory);
  if (!isInside(await realpathOrSelf(root), directoryReal)) {
    throw new SkillWriteError(
      "invalid_file_path",
      "skill directory " + directory + " resolves outside its root",
      { skill: operation.name, path: directory },
    );
  }
  const file = join(directory, "SKILL.md");
  const text = composeSkillText(operation, description);
  requireParsedSkill(operation.name, text, file);
  await snapshotFile(file, journal);
  await writeFile(file, text);
  for (const input of operation.files ?? []) {
    const relative = requireSupportPath(operation.name, input.path);
    const target = await confinedTarget(operation.name, directoryReal, relative);
    await snapshotFile(target, journal);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, input.content);
  }
  return { action: "create", name: operation.name, path: file, source: "user-data" };
}

async function requireTarget(
  policy: SkillWritePolicy,
  operation: SkillOperation,
  lockedNames: ReadonlySet<string>,
): Promise<ResolvedSkill> {
  requireName(operation.name);
  if (lockedNames.has(operation.name)) {
    throw new SkillWriteError(
      "skill_locked",
      'skill "' +
        operation.name +
        '" is locked; unlock it with "pnpm skills unlock ' +
        operation.name +
        '" before editing it',
      { skill: operation.name },
    );
  }
  const resolved = await resolveSkill(policy, operation.name);
  if (resolved === undefined) {
    throw new SkillWriteError("unknown_skill", 'skill "' + operation.name + '" does not exist', {
      skill: operation.name,
    });
  }
  requireWritableRoot(policy, resolved, operation.action);
  return resolved;
}

async function patchSkill(
  policy: SkillWritePolicy,
  operation: SkillPatchReplaceOperation | SkillPatchContentOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<SkillWriteOutcome> {
  const resolved = await requireTarget(policy, operation, lockedNames);
  const file = resolved.file;
  let current: string;
  try {
    current = await readFile(file, "utf8");
  } catch (error) {
    throw new SkillWriteError(
      "unknown_skill",
      'skill file for "' + operation.name + '" could not be read: ' + errorMessage(error),
      { skill: operation.name, path: file, cause: error },
    );
  }
  let next: string;
  if ("content" in operation) {
    next = operation.content;
  } else {
    if (operation.oldString.length === 0) {
      throw new SkillWriteError("invalid_operation", "old_string must not be empty", {
        skill: operation.name,
        path: file,
      });
    }
    const occurrences = countOccurrences(current, operation.oldString);
    if (occurrences === 0) {
      throw new SkillWriteError(
        "patch_not_found",
        "the text to replace does not occur in " + file,
        { skill: operation.name, path: file },
      );
    }
    if (occurrences > 1) {
      throw new SkillWriteError(
        "patch_not_unique",
        "the text to replace occurs " + occurrences + " times in " + file + "; quote more of it",
        { skill: operation.name, path: file },
      );
    }
    next = current.replace(operation.oldString, () => operation.newString);
  }
  requireParsedSkill(operation.name, next, file);
  await snapshotFile(file, journal);
  await writeFile(file, next);
  return { action: "patch", name: operation.name, path: file, source: resolved.summary.source };
}

async function requireBundle(
  policy: SkillWritePolicy,
  operation: SkillWriteFileOperation | SkillRemoveFileOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<{
  readonly resolved: ResolvedSkill;
  readonly directoryReal: string;
  readonly relative: string;
}> {
  const resolved = await requireTarget(policy, operation, lockedNames);
  if (!resolved.bundled) {
    throw new SkillWriteError(
      "invalid_file_path",
      'skill "' +
        operation.name +
        '" is a flat .md file and has no directory to hold supporting files',
      { skill: operation.name, path: resolved.file },
    );
  }
  const relative = requireSupportPath(operation.name, operation.filePath);
  const directoryReal = await realpath(resolved.directory);
  return { resolved, directoryReal, relative };
}

async function writeSupportFile(
  policy: SkillWritePolicy,
  operation: SkillWriteFileOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<SkillWriteOutcome> {
  const { resolved, directoryReal, relative } = await requireBundle(
    policy,
    operation,
    journal,
    lockedNames,
  );
  const target = await confinedTarget(operation.name, directoryReal, relative);
  await snapshotFile(target, journal);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, operation.fileContent);
  return {
    action: "write_file",
    name: operation.name,
    path: target,
    source: resolved.summary.source,
  };
}

async function removeSupportFile(
  policy: SkillWritePolicy,
  operation: SkillRemoveFileOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<SkillWriteOutcome> {
  const { resolved, directoryReal, relative } = await requireBundle(
    policy,
    operation,
    journal,
    lockedNames,
  );
  const target = await confinedTarget(operation.name, directoryReal, relative);
  await snapshotFile(target, journal);
  try {
    await unlink(target);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      throw new SkillWriteError("file_not_found", "no file at " + target, {
        skill: operation.name,
        path: target,
      });
    }
    throw error;
  }
  return {
    action: "remove_file",
    name: operation.name,
    path: target,
    source: resolved.summary.source,
  };
}

async function deleteSkill(
  policy: SkillWritePolicy,
  operation: SkillDeleteOperation,
  journal: Journal,
  lockedNames: ReadonlySet<string>,
): Promise<SkillWriteOutcome> {
  const resolved = await requireTarget(policy, operation, lockedNames);
  if (resolved.bundled) {
    await snapshotTree(resolved.directory, journal);
    await rm(resolved.directory, { recursive: true, force: true });
    return {
      action: "delete",
      name: operation.name,
      path: resolved.directory,
      source: resolved.summary.source,
    };
  }
  await snapshotFile(resolved.file, journal);
  await unlink(resolved.file);
  return {
    action: "delete",
    name: operation.name,
    path: resolved.file,
    source: resolved.summary.source,
  };
}

async function realpathOrSelf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return path;
  }
}

/** Structural validation of the whole batch, before the first byte is written. */
function validateBatch(operations: readonly SkillOperation[]): void {
  if (operations.length === 0) {
    throw new SkillWriteError("invalid_operation", "operations must not be empty");
  }
  for (const operation of operations) {
    requireName(operation.name);
    switch (operation.action) {
      case "create": {
        requireDescription(operation.name, operation.description);
        requireBody(operation.name, operation.body);
        for (const file of operation.files ?? []) {
          requireSupportPath(operation.name, file.path);
        }
        break;
      }
      case "patch": {
        if ("content" in operation) {
          if (operation.content.trim().length === 0) {
            throw new SkillWriteError(
              "invalid_operation",
              "a whole-file patch needs non-empty content",
              { skill: operation.name },
            );
          }
        } else if (operation.oldString.length === 0) {
          throw new SkillWriteError("invalid_operation", "old_string must not be empty", {
            skill: operation.name,
          });
        }
        break;
      }
      case "write_file": {
        requireSupportPath(operation.name, operation.filePath);
        break;
      }
      case "remove_file": {
        requireSupportPath(operation.name, operation.filePath);
        break;
      }
      case "delete":
        break;
    }
  }
}

async function lockedSkills(policy: SkillWritePolicy): Promise<ReadonlySet<string>> {
  const usage = await readSkillUsage(dataRootOf(policy));
  const locked = new Set<string>();
  for (const [name, entry] of Object.entries(usage.skills)) {
    if (entry.locked) locked.add(name);
  }
  return locked;
}

async function applyBatch(
  policy: SkillWritePolicy,
  operations: readonly SkillOperation[],
): Promise<SkillWriteResult> {
  validateBatch(operations);
  const lockedNames = await lockedSkills(policy);
  const journal: Journal = { undo: [] };
  const outcomes: SkillWriteOutcome[] = [];
  try {
    for (const operation of operations) {
      outcomes.push(await applyOne(policy, operation, journal, lockedNames));
    }
    return { outcomes };
  } catch (error) {
    const rollbackFailures: string[] = [];
    for (const undo of [...journal.undo].reverse()) {
      try {
        await undo();
      } catch (rollbackError) {
        rollbackFailures.push(errorMessage(rollbackError));
      }
    }
    if (rollbackFailures.length > 0) {
      throw new SkillWriteError(
        "rollback_failed",
        "the batch failed and " +
          rollbackFailures.length +
          " touched path(s) could not be restored: " +
          rollbackFailures.join("; ") +
          " (original failure: " +
          errorMessage(error) +
          ")",
        { cause: error },
      );
    }
    throw error;
  }
}

let writeQueue: Promise<unknown> = Promise.resolve();

/**
 * Apply one operations array atomically. Every call is serialized process-wide, so
 * two racing writes observe each other's files: a second `create` of the same name
 * fails with `skill_exists` instead of overwriting the first.
 */
export function applySkillOperations(
  policy: SkillWritePolicy,
  operations: readonly SkillOperation[],
): Promise<SkillWriteResult> {
  const run = writeQueue.then(
    () => applyBatch(policy, operations),
    () => applyBatch(policy, operations),
  );
  writeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
