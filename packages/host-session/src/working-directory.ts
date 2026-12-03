import type { PromptRegistry } from "@durable-agents/host-system-prompt";

/** The required working-directory context name (upstream `working-directory:current`). */
export const WORKING_DIRECTORY_CONTEXT_NAME = "working-directory:current";

/** The exact upstream model-facing line; the path is JSON-quoted so it is unambiguous. */
export function workingDirectoryText(cwd: string): string {
  return `Current working directory: ${JSON.stringify(cwd)}.`;
}

/**
 * The sync read the required directory line uses. The host primes it from
 * `da.working-directory` (or the workspace root) before every assembly.
 * `AssembleInput.cwd` stays the workspace root so the sandbox policy does not
 * describe a subdirectory as its root.
 */
export class WorkingDirectoryMirror {
  readonly #values = new Map<string, string>();

  get(sessionId: string): string | undefined {
    return this.#values.get(sessionId);
  }

  set(sessionId: string, cwd: string): void {
    this.#values.set(sessionId, cwd);
  }
}

/**
 * Registers the required current-directory context on the host prompt registry. The
 * directory is user context, never a system-prompt section (F2/P14). The text provider
 * reads the effective-directory mirror when the host has primed one, otherwise the
 * assembly cwd. `interpolate: false` keeps a directory name containing brace syntax
 * literal (P20), and `required: true` keeps it in the snapshot if optional runtime
 * contexts are ever suppressed (P18).
 */
export function registerWorkingDirectoryContext(
  registry: PromptRegistry,
  effective?: (sessionId: string) => string | undefined,
): () => void {
  return registry.context({
    name: WORKING_DIRECTORY_CONTEXT_NAME,
    order: registry.getContextOrder("WORKING_DIRECTORY"),
    required: true,
    interpolate: false,
    text: (input) => {
      const cwd = effective?.(input.sessionId) ?? input.cwd;
      return cwd === undefined || cwd.length === 0 ? "" : workingDirectoryText(cwd);
    },
  });
}
