import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

/**
 * First-use default Workspace directory resolution, ported from the reference's
 * Host-side policy: read the account's Documents directory from the OS, or from an
 * explicit override, and place the Workspace under
 * `<Documents>/durable-agents/default-workspace`.
 *
 * Nothing here creates a directory: `HostWorkspaceRegistry.initializeDefault` owns
 * `mkdir -p` after eligibility is known. A failed Documents resolution is not fatal:
 * the host starts at the home directory with one warning (approved deviation), and
 * the rail's Choose-folder affordance stays available.
 */

/** Stored title of the first-use Workspace; also its leaf directory name. */
export const DEFAULT_WORKSPACE_TITLE = "default-workspace";

/**
 * The container directory name under Documents, namespaced to this app.
 *
 * The reference derives it from its own product name (`reference-implementation`); porting the
 * pattern, not that literal, keeps this host's first-use Workspace out of the reference
 * GUI's own Documents folder on the same account. The leaf stays the shared
 * `default-workspace` (its title comes from the same segment).
 */
export const DEFAULT_WORKSPACE_CONTAINER = "durable-agents";

/** Deployment override of the account's Documents directory. */
export const DOCUMENTS_DIRECTORY_ENV = "DURABLE_AGENTS_DOCUMENTS_DIR";

/** The whole-documents lookup deadline; a helper that hangs cannot hold the host open. */
export const DOCUMENTS_LOOKUP_TIMEOUT_MS = 10_000;

/** The one warning the host logs when it falls back to the home directory. */
export const HOME_FALLBACK_WARNING =
  "Unable to resolve the Documents directory; using the home directory for the default workspace.";

/** A native command runner. Tests inject it; no test spawns a real OS command. */
export type NativeCommandRunner = (
  command: string,
  args: readonly string[],
  options: { readonly signal: AbortSignal },
) => Promise<{ readonly stdout: string }>;

/** Where the resolved first-use path came from, for the host's warning and tests. */
export type DefaultWorkspaceSource =
  | "workspace-override"
  | "documents-directory"
  | "environment"
  | "system-documents"
  | "home";

/** The resolved directory. Not created yet. */
export interface DefaultWorkspaceResolution {
  readonly path: string;
  readonly source: DefaultWorkspaceSource;
  /** Present only for the home fallback, which the host logs once. */
  readonly warning?: string;
}

/** Observable facts and overrides of one resolution. */
export interface DefaultWorkspaceOptions {
  /**
   * The host option's root workspace path. It wins for the first-use default and is
   * used verbatim (it is a Workspace path, not a Documents directory).
   */
  readonly workspaceOverride?: string;
  /** Explicit deployment override of the account's Documents directory. */
  readonly documentsDirectory?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly home?: string;
  /** Native command runner; defaults to a local child process. */
  readonly run?: NativeCommandRunner;
  /** Lookup deadline in milliseconds. */
  readonly timeoutMs?: number;
}

/** An explicit directory override that is not fully qualified. */
export class DefaultWorkspaceDirectoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DefaultWorkspaceDirectoryError";
  }
}

/**
 * Resolves the first-use Workspace path without creating it, in the approved
 * precedence: `workspaceOverride`, then `documentsDirectory`, then
 * `DURABLE_AGENTS_DOCUMENTS_DIR`, then the OS Documents directory, then the home
 * directory with a warning. A documents candidate is joined with
 * `<container>/<default-workspace>`; the workspace override and the home fallback
 * are used as they are.
 */
export async function resolveDefaultWorkspaceDirectory(
  options: DefaultWorkspaceOptions = {},
): Promise<DefaultWorkspaceResolution> {
  const platform = options.platform ?? process.platform;
  const paths = platform === "win32" ? win32 : posix;
  const home = options.home ?? homedir();

  const workspaceOverride = trimmed(options.workspaceOverride);
  if (workspaceOverride !== undefined) {
    return {
      path: validateFullyQualified(workspaceOverride, platform, "Workspace path"),
      source: "workspace-override",
    };
  }

  const documentsDirectory = trimmed(options.documentsDirectory);
  if (documentsDirectory !== undefined) {
    return {
      path: joinDocuments(
        validateFullyQualified(documentsDirectory, platform, "Documents directory"),
        paths,
      ),
      source: "documents-directory",
    };
  }

  const environmentValue = trimmed((options.env ?? process.env)[DOCUMENTS_DIRECTORY_ENV]);
  if (environmentValue !== undefined) {
    return {
      path: joinDocuments(
        validateFullyQualified(environmentValue, platform, "Documents directory"),
        paths,
      ),
      source: "environment",
    };
  }

  const systemDocuments = await lookupSystemDocuments(
    platform,
    home,
    paths,
    options.run ?? runNativeCommand,
    options.timeoutMs ?? DOCUMENTS_LOOKUP_TIMEOUT_MS,
  );
  if (systemDocuments !== undefined) {
    return { path: joinDocuments(systemDocuments, paths), source: "system-documents" };
  }

  return {
    path: normalizeDirectory(paths, home),
    source: "home",
    warning: HOME_FALLBACK_WARNING,
  };
}

/** The default local runner: one hidden child process, killed by the lookup deadline. */
const runNativeCommand: NativeCommandRunner = (command, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      [...args],
      { encoding: "utf8", signal: options.signal, windowsHide: true },
      (error, stdout) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve({ stdout });
      },
    );
  });

/**
 * Reads the account's Documents directory from the platform helper. Any failure
 * (missing tool, non-zero exit, deadline, unusable output) resolves `undefined`, so
 * the caller can fall back; this never throws.
 */
async function lookupSystemDocuments(
  platform: NodeJS.Platform,
  home: string,
  paths: typeof posix,
  run: NativeCommandRunner,
  timeoutMs: number,
): Promise<string | undefined> {
  const signal = AbortSignal.timeout(Math.max(1, Math.trunc(timeoutMs)));
  let stdout: string;
  try {
    switch (platform) {
      case "darwin":
        ({ stdout } = await run(
          "osascript",
          [
            "-e",
            "POSIX path of (path to documents folder from user domain without folder creation)",
          ],
          { signal },
        ));
        break;
      case "win32":
        ({ stdout } = await run(
          "powershell.exe",
          [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Environment]::GetFolderPath([Environment+SpecialFolder]::MyDocuments, [Environment+SpecialFolderOption]::DoNotVerify)",
          ],
          { signal },
        ));
        break;
      case "linux":
        ({ stdout } = await run("xdg-user-dir", ["DOCUMENTS"], { signal }));
        break;
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }

  const directory = stdout.replace(/[\r\n]+$/, "");
  if (directory.trim().length === 0) return undefined;
  // XDG reports the home directory when this user directory is disabled.
  if (
    platform === "linux" &&
    normalizeDirectory(paths, directory) === normalizeDirectory(paths, home)
  ) {
    return undefined;
  }
  try {
    return validateFullyQualified(directory, platform, "Documents directory");
  } catch {
    return undefined;
  }
}

/** Normalizes an absolute directory and drops a trailing separator (except a filesystem root). */
function normalizeDirectory(paths: typeof posix, directory: string): string {
  const normalized = paths.normalize(directory);
  const root = paths.parse(normalized).root;
  if (normalized.length > root.length && normalized.endsWith(paths.sep)) {
    return normalized.slice(0, -1);
  }
  return normalized;
}

/** Joins a Documents directory with the shared container and the default leaf. */
function joinDocuments(directory: string, paths: typeof posix): string {
  return paths.join(directory, DEFAULT_WORKSPACE_CONTAINER, DEFAULT_WORKSPACE_TITLE);
}

/**
 * Requires a fully qualified directory without resolving it against the process
 * cwd. On Windows a drive-relative root (`\` or `/`) is not fully qualified.
 */
function validateFullyQualified(
  directory: string,
  platform: NodeJS.Platform,
  label: string,
): string {
  const paths = platform === "win32" ? win32 : posix;
  const root = paths.parse(directory).root;
  if (!paths.isAbsolute(directory) || (platform === "win32" && (root === "\\" || root === "/"))) {
    throw new DefaultWorkspaceDirectoryError(`${label} must be fully qualified: '${directory}'`);
  }
  return normalizeDirectory(paths, directory);
}

function trimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  return text.length === 0 ? undefined : text;
}
