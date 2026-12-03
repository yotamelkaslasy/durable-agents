/**
 * The running host's release facts, shown at the bottom of Settings > General.
 *
 * The version is the repository's package version; the commit is the operator's
 * `DURABLE_AGENTS_COMMIT` override or the checkout's short HEAD. Neither lookup may
 * prevent the host from opening, so every failure degrades to `unknown`/`null`.
 */
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { AppInfo } from "@durable-agents/contracts";

const execFileAsync = promisify(execFile);

const ROOT_PACKAGE_JSON = new URL("../../../package.json", import.meta.url);
const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The repository version, or `unknown` when the checkout has no readable package. */
async function readVersion(): Promise<string> {
  try {
    const raw = await readFile(ROOT_PACKAGE_JSON, "utf8");
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" &&
      value !== null &&
      "version" in value &&
      typeof (value as { version?: unknown }).version === "string" &&
      (value as { version: string }).version.length > 0
    ) {
      return (value as { version: string }).version;
    }
  } catch {
    // A packaged host without the repository keeps the honest unknown label.
  }
  return "unknown";
}

/** The short HEAD commit, or `null` when there is no git checkout or git is unavailable. */
async function readCommit(): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", REPOSITORY_ROOT, "rev-parse", "--short=8", "HEAD"],
      { timeout: 2_000, maxBuffer: 4_096, windowsHide: true },
    );
    const commit = stdout.trim();
    return commit.length === 0 ? null : commit;
  } catch {
    return null;
  }
}

/** Read the release facts once at open. Never throws. */
export async function readAppInfo(
  env: Readonly<Record<string, string | undefined>>,
): Promise<AppInfo> {
  const requested = env["DURABLE_AGENTS_COMMIT"]?.trim();
  const [version, commit] = await Promise.all([
    readVersion(),
    requested === undefined || requested === "" ? readCommit() : Promise.resolve(requested),
  ]);
  return { version, commit };
}
