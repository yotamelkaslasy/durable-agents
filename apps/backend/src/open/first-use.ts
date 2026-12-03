import { mkdir } from "node:fs/promises";
import {
  resolveDefaultWorkspaceDirectory,
  type DefaultWorkspaceResolution,
} from "@durable-agents/host-workspace";
import type { OpenHostOptions } from "../host-contract.js";

/** The first-use facts: the resolved directory, the root's cwd, and the resolver itself. */
export interface FirstUse {
  /** The first-use default directory on a fresh store; undefined on an existing one. */
  readonly firstUsePath: string | undefined;
  /** The root session's fixed cwd. */
  readonly rootCwd: string;
  /** The Documents resolution, for a later explicit "create the default workspace". */
  readonly resolve: () => Promise<DefaultWorkspaceResolution>;
}

/**
 * A store with no session headers is a fresh install: its root session must be created
 * in the first-use default Workspace, which is resolved (and created) before
 * `harness.root` because the root needs a cwd at creation. An existing store keeps its
 * root's stored cwd and replays its registry on open.
 */
export async function resolveFirstUse(
  options: OpenHostOptions,
  freshStore: boolean,
): Promise<FirstUse> {
  let firstUseWarningLogged = false;
  const resolve = async (): Promise<DefaultWorkspaceResolution> => {
    const resolution = await resolveDefaultWorkspaceDirectory({
      ...(options.workspace === undefined ? {} : { workspaceOverride: options.workspace }),
      ...(options.documentsDirectory === undefined
        ? {}
        : { documentsDirectory: options.documentsDirectory }),
    });
    if (resolution.warning !== undefined && !firstUseWarningLogged) {
      firstUseWarningLogged = true;
      console.warn(`[durable-agents] ${resolution.warning}`);
    }
    return resolution;
  };
  const firstUsePath = freshStore ? (await resolve()).path : undefined;
  if (firstUsePath !== undefined) await mkdir(firstUsePath, { recursive: true });
  // The root's fixed cwd: the resolved first-use directory on a fresh store, else the
  // host option or the process directory (an existing root keeps its stored cwd).
  const rootCwd = firstUsePath ?? options.workspace ?? process.cwd();
  return { firstUsePath, rootCwd, resolve };
}
