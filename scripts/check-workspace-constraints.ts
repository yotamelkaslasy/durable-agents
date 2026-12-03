/**
 * check-workspace-constraints.ts
 *
 * Checks the pnpm workspace's member manifests against the local supply-chain
 * invariants: every member is private and shares the root version, local packages
 * link through `workspace:*`, only the root build task builds `packages/*`, and a
 * third-party dependency names a semver range, `catalog:` or an `npm:` alias.
 *
 * Also checks the five Pi pins (`AGENTS.md`): each is declared once, as an exact
 * version in the workspace catalog, and every manifest reads it as `catalog:`.
 * The lock's `catalogs.default` must record the same specifier and version, so a
 * bump that misses the catalog or the lock fails here instead of at install.
 *
 * The `pnpm-workspace.yaml` `packages:` and `catalog:` blocks and the lock's
 * `catalogs:` block are read line by line; the repo forbids a new runtime
 * dependency and those files' shapes are fixed.
 *
 * Usage: vpx scripts/check-workspace-constraints.ts
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const WORKSPACE_FILE = "pnpm-workspace.yaml";
const LOCK_FILE = "pnpm-lock.yaml";
const ROOT_MANIFEST = "package.json";
const LOCAL_PACKAGE_PREFIX = "@durable-agents/";
export const DEPENDENCY_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

/**
 * The five Pi packages pinned together by product decision (`AGENTS.md`). The
 * catalog is their one home: a bump edits five catalog lines, and a manifest that
 * spells a version itself is the miss this list exists to catch.
 */
const PINNED_PACKAGES = [
  "@earendil-works/chord",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-codemode",
  "@earendil-works/pi-durable",
  "@earendil-works/pi-telemetry",
] as const;
const PINNED = new Set<string>(PINNED_PACKAGES);

/** One `- <glob>` item inside the `packages:` block, quoted or plain. */
const MEMBER_ITEM = /^ {2}- (?:"([^"]+)"|'([^']+)'|([^\s#]+))(?: +#.*)?$/;
/** A top-level key ends the `packages:` block. */
const TOP_LEVEL_KEY = /^\S/;
/** One `name: version` entry at two-space indent, quoted or plain. */
const CATALOG_ENTRY = /^ {2}(?:"([^"]+)"|'([^']+)'|([^\s:][^:]*?)):[ \t]+(\S.*?)\s*$/;
/** One package key inside the lock's `default:` catalog, at four-space indent. */
const LOCK_CATALOG_KEY = /^ {4}(?:"([^"]+)"|'([^']+)'|([^\s:]+)):\s*$/;
/** One `specifier:` or `version:` field of a lock catalog entry, at six spaces. */
const LOCK_CATALOG_FIELD = /^ {6}(specifier|version):[ \t]+(\S.*?)\s*$/;
/** An exact release version: no range operator, no partial, no dist-tag. */
const EXACT_VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
/** A complete comparator token: `^1.2.3`, `>=1.2.3`, `1.2.3-rc.1`, `v1`, ... */
const SEMVER_TOKEN =
  /^(?:[\^~]|>=|<=|>|<|=)?v?\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
/** An x-range token: `1.x`, `1.2.*`, `^1.x`. */
const SEMVER_XRANGE = /^(?:[\^~]|>=|<=|>|<|=)?v?\d+(?:\.\d+)?(?:\.[xX*])$/;

/** One workspace member manifest and its repo-relative path with posix separators. */
export interface WorkspaceManifest {
  readonly path: string;
  readonly manifest: Record<string, unknown>;
}

/** One invariant failure: the manifest path as printed and the reason without it. */
export interface WorkspaceViolation {
  readonly path: string;
  readonly reason: string;
}

/** The repo-relative path with `/` separators, so output is stable on every platform. */
function toPosix(root: string, file: string): string {
  return relative(root, file).split(sep).join("/");
}

/** A quoted YAML scalar without its quotes; anything else trimmed. */
function unquote(value: string): string {
  const trimmed = value.trim();
  const quote = trimmed[0];
  if (trimmed.length >= 2 && (quote === '"' || quote === "'") && trimmed.at(-1) === quote)
    return trimmed.slice(1, -1);
  return trimmed;
}

/** The workspace file as lines, or a loud error naming the path. */
function readWorkspaceLines(root: string): string[] {
  const file = join(root, WORKSPACE_FILE);
  try {
    return readFileSync(file, "utf-8").split(/\r?\n/);
  } catch {
    throw new Error(`${WORKSPACE_FILE}: cannot read the workspace file at ${file}`);
  }
}

/** The `packages:` globs, or a loud error for a shape this reader does not implement. */
function readMemberPatterns(root: string): string[] {
  const lines = readWorkspaceLines(root);

  const start = lines.findIndex((line) => line.startsWith("packages:"));
  if (start === -1) throw new Error(`${WORKSPACE_FILE}: expected a top-level "packages:" block`);
  const header = lines[start] ?? "";
  if (!/^packages:\s*(?:#.*)?$/.test(header))
    throw new Error(
      `${WORKSPACE_FILE}:${start + 1}: "packages:" must be a block list of globs, not "${header}"`,
    );

  const patterns: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (TOP_LEVEL_KEY.test(line)) break;
    const match = MEMBER_ITEM.exec(line);
    if (!match)
      throw new Error(
        `${WORKSPACE_FILE}:${index + 1}: unsupported "packages:" entry "${line}"; expected ` +
          `a two-space "- <glob>"`,
      );
    const pattern = match[1] ?? match[2] ?? match[3] ?? "";
    if (pattern.length === 0)
      throw new Error(`${WORKSPACE_FILE}:${index + 1}: empty "packages:" glob`);
    patterns.push(pattern);
  }

  if (patterns.length === 0)
    throw new Error(`${WORKSPACE_FILE}: "packages:" is empty; list at least one member glob`);
  return patterns;
}

/** Directories one pattern matches; only whole `*` segments are supported. */
function expandMemberPattern(root: string, pattern: string): string[] {
  const segments = pattern.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === ".."))
    throw new Error(
      `${WORKSPACE_FILE}: unsupported member glob "${pattern}"; use repo-relative segments`,
    );
  for (const segment of segments) {
    if (segment.includes("*") && segment !== "*")
      throw new Error(
        `${WORKSPACE_FILE}: unsupported wildcard in member glob "${pattern}"; ` +
          `only one-level "*" segments are read`,
      );
  }

  let dirs = [root];
  for (const segment of segments) {
    const next: string[] = [];
    for (const dir of dirs) {
      if (segment === "*") {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) next.push(join(dir, entry.name));
        }
      } else {
        const candidate = join(dir, segment);
        if (existsSync(candidate) && statSync(candidate).isDirectory()) next.push(candidate);
      }
    }
    dirs = next;
  }
  return dirs;
}

/** A member `package.json`, read loud: bad JSON or a non-object stops the gate. */
function readManifest(root: string, file: string): Record<string, unknown> {
  const path = toPosix(root, file);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf-8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${path}: package.json is not valid JSON (${message})`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new Error(`${path}: package.json must be a JSON object`);
  return parsed as Record<string, unknown>;
}

/** The root manifest's version, which every member must share. */
function readRootVersion(root: string): string {
  const manifest = readManifest(root, join(root, ROOT_MANIFEST));
  const version = manifest.version;
  if (typeof version !== "string" || version.length === 0)
    throw new Error(`${ROOT_MANIFEST}: "version" is required; members share it`);
  return version;
}

/**
 * The workspace members, expanded from the `packages:` globs. Throws for an
 * unsupported workspace-file shape, a glob that matches nothing, a matched
 * directory with no manifest, and a manifest that does not parse.
 */
export function readWorkspaceManifests(root: string = process.cwd()): WorkspaceManifest[] {
  const seen = new Set<string>();
  const manifests: WorkspaceManifest[] = [];

  for (const pattern of readMemberPatterns(root)) {
    const dirs = expandMemberPattern(root, pattern);
    if (dirs.length === 0)
      throw new Error(`${WORKSPACE_FILE}: member glob "${pattern}" matches no package directory`);
    for (const dir of dirs) {
      const manifestPath = join(dir, "package.json");
      if (!existsSync(manifestPath))
        throw new Error(
          `${WORKSPACE_FILE}: member directory "${toPosix(root, dir)}" has no package.json`,
        );
      if (seen.has(manifestPath)) continue;
      seen.add(manifestPath);
      manifests.push({
        path: toPosix(root, manifestPath),
        manifest: readManifest(root, manifestPath),
      });
    }
  }

  if (manifests.length === 0)
    throw new Error(`${WORKSPACE_FILE}: "packages:" matched no workspace member`);
  manifests.sort((left, right) => left.path.localeCompare(right.path));
  return manifests;
}

/** A member whose top-level directory is `packages`; `apps/*` keeps its own build. */
function isPackagesMember(manifest: WorkspaceManifest): boolean {
  return manifest.path.split("/")[0] === "packages";
}

/** A declared `scripts.build`, whatever its command; presence is the fact checked. */
function declaresBuild(manifest: WorkspaceManifest): boolean {
  const scripts = manifest.manifest.scripts;
  return typeof scripts === "object" && scripts !== null && "build" in scripts;
}

/**
 * The manifest-level rules: private, shared version, and the `packages/*` build
 * rule. Reasons carry no path; `findWorkspaceViolations` pairs each with it.
 */
export function checkWorkspaceManifest(manifest: WorkspaceManifest, rootVersion: string): string[] {
  const reasons: string[] = [];
  const fields = manifest.manifest;

  if (fields.private !== true)
    reasons.push('"private": true is required; a workspace member is never published');
  if (fields.version !== rootVersion) {
    const found = typeof fields.version === "string" ? `"${fields.version}"` : "no version";
    reasons.push(`version ${found} must equal the root version "${rootVersion}"`);
  }
  if (isPackagesMember(manifest) && declaresBuild(manifest))
    reasons.push(
      'a packages/* member declares a "build" script; the root build task owns packages',
    );
  return reasons;
}

/** `catalog:` or a named `catalog:<name>`. */
function isCatalogSpec(spec: string): boolean {
  return /^catalog:(?:[A-Za-z][A-Za-z0-9_-]*)?$/.test(spec);
}

/** `npm:<name>@<range>`: the alias target must be a semver range, not a dist-tag. */
function isNpmAlias(spec: string): boolean {
  if (!spec.startsWith("npm:")) return false;
  const target = spec.slice("npm:".length);
  const at = target.lastIndexOf("@");
  if (at <= 0) return false;
  return isSemverRange(target.slice(at + 1));
}

function isVersionToken(token: string): boolean {
  return SEMVER_TOKEN.test(token) || SEMVER_XRANGE.test(token);
}

/** A semver range: comparators, `||` alternatives, hyphen ranges and x-ranges. */
function isSemverRange(spec: string): boolean {
  const value = spec.trim();
  if (value === "" || value === "*") return false;
  return value.split("||").every((part) => {
    const alternative = part.trim();
    if (alternative.length === 0) return false;
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(alternative);
    if (hyphen) return isVersionToken(hyphen[1] ?? "") && isVersionToken(hyphen[2] ?? "");
    return alternative.split(/\s+/).every(isVersionToken);
  });
}

/** A dist-tag is a bare name (`latest`, `next`) or the wildcard `*`. */
function isDistTag(spec: string): boolean {
  return spec === "*" || /^[A-Za-z][A-Za-z0-9._-]*$/.test(spec);
}

function isPathSpec(spec: string): boolean {
  return (
    /^(?:file|link|portal|patch|exec|workspace):/.test(spec) ||
    spec.startsWith("./") ||
    spec.startsWith("../") ||
    spec.startsWith("/")
  );
}

function isGitOrUrlSpec(spec: string): boolean {
  return /^(?:git\+|git:|https?:|ssh:|github:|gitlab:|bitbucket:)/.test(spec);
}

/** Why a third-party specifier is refused, or `undefined` when it is allowed. */
function thirdPartySpecProblem(spec: string): string | undefined {
  if (isCatalogSpec(spec) || isNpmAlias(spec) || isSemverRange(spec)) return undefined;
  const advice = 'use a semver range, "catalog:" or an "npm:" alias';
  if (isDistTag(spec)) return `uses the dist-tag "${spec}"; ${advice}`;
  if (isPathSpec(spec)) return `uses the path spec "${spec}"; ${advice}`;
  if (isGitOrUrlSpec(spec)) return `uses the git or URL spec "${spec}"; ${advice}`;
  return `has the unsupported spec "${spec}"; ${advice}`;
}

/**
 * The dependency-protocol rules: a `@durable-agents/*` dependency is
 * `workspace:*`, and a third-party specifier is a range, `catalog:` or an
 * `npm:` alias.
 */
export function checkWorkspaceProtocol(manifest: WorkspaceManifest): string[] {
  const reasons: string[] = [];
  const fields = manifest.manifest;

  for (const section of DEPENDENCY_SECTIONS) {
    const dependencies = fields[section];
    if (dependencies === undefined) continue;
    if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies)) {
      reasons.push(`"${section}" must be an object of dependency names to specifiers`);
      continue;
    }
    for (const [name, spec] of Object.entries(dependencies as Record<string, unknown>)) {
      if (typeof spec !== "string") {
        reasons.push(`"${name}" in ${section} has a non-string specifier`);
        continue;
      }
      if (name.startsWith(LOCAL_PACKAGE_PREFIX)) {
        if (spec !== "workspace:*")
          reasons.push(`"${name}" in ${section} must use "workspace:*" (found "${spec}")`);
        continue;
      }
      const problem = thirdPartySpecProblem(spec);
      if (problem) reasons.push(`"${name}" in ${section} ${problem}`);
    }
  }
  return reasons;
}

/** One lock catalog entry: the recorded specifier and the resolved version. */
interface LockCatalogEntry {
  readonly specifier: string;
  readonly version: string;
}

/** The workspace catalog as name to version, or a loud error for an unsupported shape. */
function readCatalog(root: string): Map<string, string> {
  const lines = readWorkspaceLines(root);
  const start = lines.findIndex((line) => line.startsWith("catalog:"));
  if (start === -1) throw new Error(`${WORKSPACE_FILE}: expected a top-level "catalog:" block`);
  const header = lines[start] ?? "";
  if (!/^catalog:\s*(?:#.*)?$/.test(header))
    throw new Error(
      `${WORKSPACE_FILE}:${start + 1}: "catalog:" must be a block of "name: version" entries, not "${header}"`,
    );

  const catalog = new Map<string, string>();
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (TOP_LEVEL_KEY.test(line)) break;
    const match = CATALOG_ENTRY.exec(line);
    if (!match)
      throw new Error(
        `${WORKSPACE_FILE}:${index + 1}: unsupported "catalog:" entry "${line}"; expected ` +
          `a two-space "name: version"`,
      );
    const name = match[1] ?? match[2] ?? match[3] ?? "";
    const version = unquote(match[4] ?? "");
    if (name.length === 0 || version.length === 0)
      throw new Error(`${WORKSPACE_FILE}:${index + 1}: empty "catalog:" entry "${line}"`);
    if (catalog.has(name))
      throw new Error(`${WORKSPACE_FILE}:${index + 1}: duplicate "catalog:" entry "${name}"`);
    catalog.set(name, version);
  }
  return catalog;
}

/** The lock's `catalogs.default` entries, or a loud error for an unsupported shape. */
function readLockCatalog(root: string): Map<string, LockCatalogEntry> {
  const file = join(root, LOCK_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf-8");
  } catch {
    throw new Error(`${LOCK_FILE}: cannot read the lockfile at ${file}`);
  }
  const lines = text.split(/\r?\n/);

  const start = lines.findIndex((line) => line.startsWith("catalogs:"));
  if (start === -1) throw new Error(`${LOCK_FILE}: expected a top-level "catalogs:" block`);
  if (!/^catalogs:\s*(?:#.*)?$/.test(lines[start] ?? ""))
    throw new Error(`${LOCK_FILE}:${start + 1}: "catalogs:" must be a block`);

  let defaultAt = -1;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (TOP_LEVEL_KEY.test(line)) break;
    if (/^ {2}default:\s*$/.test(line)) {
      defaultAt = index;
      break;
    }
    throw new Error(
      `${LOCK_FILE}:${index + 1}: unsupported "catalogs:" entry "${line}"; expected "  default:"`,
    );
  }
  if (defaultAt === -1) throw new Error(`${LOCK_FILE}: "catalogs:" has no "default:" catalog`);

  const catalog = new Map<string, LockCatalogEntry>();
  let name: string | undefined;
  let specifier: string | undefined;
  let version: string | undefined;
  const flush = (): void => {
    if (name === undefined) return;
    if (specifier === undefined || version === undefined)
      throw new Error(
        `${LOCK_FILE}: catalog entry "${name}" needs a six-space "specifier:" and "version:"`,
      );
    catalog.set(name, { specifier, version });
    name = undefined;
    specifier = undefined;
    version = undefined;
  };

  for (let index = defaultAt + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    if (TOP_LEVEL_KEY.test(line) || /^ {2}\S/.test(line)) break;
    const key = LOCK_CATALOG_KEY.exec(line);
    if (key) {
      flush();
      name = key[1] ?? key[2] ?? key[3] ?? "";
      if (name.length === 0)
        throw new Error(`${LOCK_FILE}:${index + 1}: empty "catalogs.default" package key`);
      continue;
    }
    const field = LOCK_CATALOG_FIELD.exec(line);
    if (field && name !== undefined) {
      const value = unquote(field[2] ?? "");
      if (field[1] === "specifier") specifier = value;
      else version = value;
      continue;
    }
    throw new Error(
      `${LOCK_FILE}:${index + 1}: unsupported "catalogs.default" line "${line}"; expected ` +
        `a four-space package key or its six-space "specifier:"/"version:"`,
    );
  }
  flush();
  return catalog;
}

/**
 * The pin rule per manifest: a pinned package reads the catalog. Reasons carry no
 * path; `findWorkspaceViolations` pairs each with it.
 */
export function checkPinnedDeclarations(manifest: WorkspaceManifest): string[] {
  const reasons: string[] = [];
  const fields = manifest.manifest;
  for (const section of DEPENDENCY_SECTIONS) {
    const dependencies = fields[section];
    if (dependencies === undefined) continue;
    if (typeof dependencies !== "object" || dependencies === null || Array.isArray(dependencies))
      continue;
    for (const [name, spec] of Object.entries(dependencies as Record<string, unknown>)) {
      if (!PINNED.has(name) || spec === "catalog:") continue;
      const found = typeof spec === "string" ? `"${spec}"` : "a non-string specifier";
      reasons.push(
        `"${name}" in ${section} declares ${found}; the five Pi packages are pinned once in the ` +
          `workspace catalog — use "catalog:"`,
      );
    }
  }
  return reasons;
}

/**
 * The catalog side: every pinned package has one exact catalog entry, and the
 * lock records the same specifier and resolved version.
 */
function checkPinnedCatalog(
  catalog: ReadonlyMap<string, string>,
  lock: ReadonlyMap<string, LockCatalogEntry>,
): WorkspaceViolation[] {
  const violations: WorkspaceViolation[] = [];
  for (const name of PINNED_PACKAGES) {
    const pinned = catalog.get(name);
    if (pinned === undefined) {
      violations.push({
        path: WORKSPACE_FILE,
        reason: `"${name}" has no catalog entry; the five Pi packages are pinned there and every manifest reads it`,
      });
      continue;
    }
    if (!EXACT_VERSION.test(pinned)) {
      violations.push({
        path: WORKSPACE_FILE,
        reason: `"${name}" is "${pinned}"; the five Pi pins are exact versions`,
      });
      continue;
    }
    const recorded = lock.get(name);
    if (recorded === undefined) {
      violations.push({
        path: LOCK_FILE,
        reason: `"${name}" has no "catalogs.default" entry; run \`vp install\` to record the catalog`,
      });
      continue;
    }
    if (recorded.specifier !== pinned)
      violations.push({
        path: LOCK_FILE,
        reason: `"${name}" records specifier "${recorded.specifier}" but ${WORKSPACE_FILE} pins "${pinned}"; run \`vp install\``,
      });
    if (recorded.version !== pinned)
      violations.push({
        path: LOCK_FILE,
        reason: `"${name}" resolved to "${recorded.version}" but ${WORKSPACE_FILE} pins "${pinned}"; run \`vp install\``,
      });
  }
  return violations;
}

/** Every workspace violation, in manifest, then catalog, then lock order. */
export function findWorkspaceViolations(root: string = process.cwd()): WorkspaceViolation[] {
  const rootVersion = readRootVersion(root);
  const manifests = readWorkspaceManifests(root);
  const violations: WorkspaceViolation[] = [];
  for (const manifest of manifests) {
    const reasons = [
      ...checkWorkspaceManifest(manifest, rootVersion),
      ...checkWorkspaceProtocol(manifest),
      ...checkPinnedDeclarations(manifest),
    ];
    for (const reason of reasons) violations.push({ path: manifest.path, reason });
  }
  violations.push(...checkPinnedCatalog(readCatalog(root), readLockCatalog(root)));
  return violations;
}

function isMain(): boolean {
  return import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href;
}

if (isMain()) {
  try {
    const violations = findWorkspaceViolations();
    if (violations.length > 0) {
      for (const violation of violations) console.log(`${violation.path}: ${violation.reason}`);
      console.error(`${violations.length} workspace violation(s) found.`);
      process.exit(1);
    }
    console.log("All workspace manifests pass the constraints.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
