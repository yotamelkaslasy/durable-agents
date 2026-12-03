import { LspError } from "./errors.js";
import { createLspService } from "./service.js";
import { createVtslsServer, type LspVtslsConfig } from "./stdio/index.js";
import type {
  LspBackend,
  LspLogEntry,
  LspOperations,
  LspServerStatus,
  LspService,
} from "./types.js";

/** The composed LSP capability: one seam, the one configured backend, one teardown. */
export interface ConfiguredLsp extends LspOperations {
  /** The seam the model-facing tool queries; it publishes at most one backend. */
  readonly service: LspService;
  /** Whether a backend is configured now. */
  hasBackend(): boolean;
  /**
   * Replace the live backend with the one `config` names, or publish none for `undefined`:
   * validate it, publish it whole and close the replaced backend's processes. Idempotent for
   * a repeated identical config only in the sense that it rebuilds; a later query starts fresh.
   */
  reconfigure(config: LspVtslsConfig | undefined): Promise<void>;
  /**
   * Publish none, then close the backend's pooled servers. Idempotent: the second call
   * returns the same teardown. The backend is unpublished first so no query can enter a
   * draining process.
   */
  dispose(): Promise<void>;
}

/**
 * Validate one server config without starting a process: its shape and bounds, then its
 * extension admission on a scratch seam. This is the gate a Settings save runs before it
 * persists a config the live host could not apply.
 */
export function validateVtslsSettings(config: LspVtslsConfig | undefined): void {
  if (config === undefined) return;
  // Construction validates the shape; the scratch seam admits the extension map. Nothing is
  // spawned, so there is no process to close.
  createLspService().setBackend(createVtslsServer(config));
}

/**
 * Compose the LSP seam with the one language server a settings document names.
 *
 * Creation validates the entry and publishes it whole: a malformed config or an invalid
 * extension map throws before this function returns, and the seam publishes no partial
 * backend. No config is the unconfigured state and publishes nothing. The executable is
 * still resolved lazily on the first query, so a missing binary cannot fail host open.
 * @param config - the one local language-server configuration, or undefined for none.
 * @returns the seam, its operational surface and one idempotent teardown.
 * @throws Error when the config entry or its extension map is invalid.
 */
export function createConfiguredLsp(config: LspVtslsConfig | undefined): ConfiguredLsp {
  const service = createLspService();
  validateVtslsSettings(config);
  let current: LspBackend | undefined =
    config === undefined ? undefined : createVtslsServer(config);
  service.setBackend(current);
  let disposed = false;
  let teardown: Promise<void> | undefined;
  /** Serialize reconfiguration and final teardown: a save never interleaves with a close. */
  let queue: Promise<void> = Promise.resolve();

  function enqueue(run: () => Promise<void>): Promise<void> {
    const next = queue.then(run);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /** Publish the one backend or nothing; the caller owns the replaced backend's teardown. */
  function swap(next: LspBackend | undefined): LspBackend | undefined {
    return service.setBackend(next);
  }

  return {
    service,
    hasBackend(): boolean {
      return current !== undefined;
    },
    reconfigure(nextConfig): Promise<void> {
      if (disposed) {
        return Promise.reject(new Error("lsp: the configured capability is disposed"));
      }
      // Validate before the serialized swap so a bad config leaves the old backend serving.
      validateVtslsSettings(nextConfig);
      const next = nextConfig === undefined ? undefined : createVtslsServer(nextConfig);
      return enqueue(async () => {
        if (disposed) throw new Error("lsp: the configured capability is disposed");
        const previous = swap(next);
        current = next;
        if (previous !== undefined) await previous.dispose();
      });
    },
    status(): LspServerStatus | null {
      return current === undefined ? null : current.status();
    },
    async warm(workspaceRoot: string, signal?: AbortSignal): Promise<LspServerStatus | null> {
      const backend = current;
      if (backend === undefined) return null;
      try {
        return await backend.warm(workspaceRoot, signal);
      } catch (error) {
        if (error instanceof LspError || signal?.aborted === true) throw error;
        throw new LspError(
          `workspace root "${workspaceRoot}" cannot be warmed: ${error instanceof Error ? error.message : String(error)}`,
          "LSP_INVALID_WORKSPACE",
        );
      }
    },
    async restart(): Promise<LspServerStatus | null> {
      const backend = current;
      if (backend === undefined) return null;
      return await backend.restart();
    },
    logs(limit?: number): readonly LspLogEntry[] {
      return current === undefined ? [] : current.logs(limit);
    },
    dispose(): Promise<void> {
      if (teardown !== undefined) return teardown;
      disposed = true;
      teardown = enqueue(async () => {
        const previous = swap(undefined);
        current = undefined;
        if (previous !== undefined) await previous.dispose();
      });
      return teardown;
    },
  };
}
