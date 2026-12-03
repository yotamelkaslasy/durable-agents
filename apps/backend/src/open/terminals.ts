import type { SandboxMode, TerminalSettings } from "@durable-agents/contracts";
import type { SandboxProvider } from "@durable-agents/host-sandbox";
import {
  createLocalPtyBackend,
  supportsLocalPty,
  TerminalSessionService,
  type PtyConfigInput,
} from "@durable-agents/host-terminal";
import { safeShellEnv } from "@durable-agents/host-workspace";

/** The host's one terminal capability: the service plus its lifecycle calls. */
export interface HostTerminals {
  /** The owner-scoped PTY registry the composition root hands to binders. */
  readonly service: TerminalSessionService;
  /** Service disposal: close every owned terminal and clear the registry. */
  dispose(): Promise<void>;
}

export interface OpenTerminalsDeps {
  /** The host's one sandbox provider: every confined terminal starts through it. */
  readonly sandboxProvider: SandboxProvider;
  /** The live deployment default sandbox mode. */
  readonly sandboxDefaultMode: () => SandboxMode;
  /** The live standing extra writable roots, read at each terminal spawn. */
  readonly sandboxAdditionalWritableRoots: () => readonly string[];
  /**
   * The live terminal policy (`settings.terminal`). The backend resolves it at every
   * spawn, so a Settings save reaches the next terminal: the scrollback buffer and the
   * send bound are created with the session, never with the host.
   */
  readonly terminalSettings: () => TerminalSettings;
  /** The target platform; tests override it to exercise the unsupported path. */
  readonly platform?: NodeJS.Platform;
}

/**
 * The backend configuration one terminal policy snapshot supplies: the two fields the
 * local PTY per-session lifecycle reads. The rest of the backend's readiness contract
 * keeps upstream's defaults.
 * @param settings - the live `settings.terminal` section.
 * @returns A partial backend configuration for the next spawn.
 */
export function ptyConfigFor(settings: TerminalSettings): PtyConfigInput {
  return {
    scrollbackLines: settings.scrollbackLines,
    timeoutMs: settings.sendTimeoutMs,
  };
}

/**
 * Construct the host's terminal capability. On Linux and macOS the local node-pty
 * backend is registered under `shell`; on any other platform the service still exists
 * with no backend, so a terminal request fails closed with `NO_BACKEND` instead of the
 * host refusing to open. The backend's environment is this host's safe shell allowlist
 * (the same one `bash` runs with), so a PTY cannot see a credential the shell tools
 * cannot, and its config is a live reader over `settings.terminal`.
 * @param deps - the host's sandbox seam, live terminal policy and platform.
 * @returns The service and its disposal.
 */
export function openTerminals(deps: OpenTerminalsDeps): HostTerminals {
  const platform = deps.platform ?? process.platform;
  const service = new TerminalSessionService();
  let unregister: (() => void) | undefined;
  if (supportsLocalPty(platform)) {
    const backend = createLocalPtyBackend({
      sandbox: {
        provider: deps.sandboxProvider,
        defaultMode: deps.sandboxDefaultMode,
        additionalWritableRoots: deps.sandboxAdditionalWritableRoots,
      },
      environment: (extra) => safeShellEnv(extra),
      // A live reader, not a snapshot: the backend resolves and validates it again at
      // every spawn, so a Settings save reaches the next terminal session.
      config: () => ptyConfigFor(deps.terminalSettings()),
      platform,
    });
    unregister = service.registerBackend(backend);
  }
  return {
    service,
    dispose: async () => {
      try {
        await service.close();
      } finally {
        unregister?.();
        unregister = undefined;
      }
    },
  };
}
