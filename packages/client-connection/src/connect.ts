import {
  CHORD_PORT,
  Directory,
  HostHealth,
  LOCAL_PRINCIPAL,
  Lsp,
  Session,
  Settings,
  Schedule,
  Workspaces,
  type HostHealthView,
} from "@durable-agents/contracts";
import { createHost, isChordError, webSocketLink, type Reference } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";

import type { ConnectionFailure } from "./recovery.js";
import { webSocketLike } from "./web-socket.js";

export const READY_WARN_MS = 3_000;
export const READY_TIMEOUT_MS = 15_000;

/** The physical socket and process-owned health grant did not arrive in time. */
export class ReadinessTimeoutError extends Error {
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(`backend was not ready within ${String(timeoutMs)}ms (socket and health grant)`);
    this.name = "ReadinessTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export function terminalConnectionFailure(error: unknown): ConnectionFailure | undefined {
  if (!isChordError(error)) return undefined;
  if (error.code === "contract_mismatch") return { code: error.code, message: error.message };
  if (error.code === "forbidden") return { code: "forbidden", message: error.message };
  return undefined;
}

function closeQuietly(host: ReturnType<typeof createHost> | undefined): void {
  if (host !== undefined) void Promise.resolve(host.close(BACKGROUND_CONTEXT)).catch(() => {});
}

export interface RuntimeHandles {
  readonly generation: string;
  readonly directory: Reference<typeof Directory>;
  readonly workspaces: Reference<typeof Workspaces>;
  readonly settings: Reference<typeof Settings>;
  readonly schedule: Reference<typeof Schedule>;
  readonly lsp: Reference<typeof Lsp>;
}

/** Health survives the runtime; runtime handles are scoped to its UUID generation. */
export interface LocalLink {
  readonly healthHandle: Reference<typeof HostHealth>;
  readonly browser: ReturnType<typeof createHost>;
  health(): HostHealthView;
  runtime(): RuntimeHandles | null;
  onChange(listener: () => void): () => void;
  session(id: string): Promise<Reference<typeof Session>>;
  onLost(listener: (error?: unknown) => void): () => void;
  close(): void;
}

export interface OpenLocalLinkOptions {
  readonly readyWarnMs?: number;
  readonly readyTimeoutMs?: number;
  readonly warn?: (message: string) => void;
}

/** Open the process-owned health facet first; runtime grants never block health readiness. */
export function openLocalLink(
  port = CHORD_PORT,
  options: OpenLocalLinkOptions = {},
): Promise<LocalLink> {
  const warnMs = options.readyWarnMs ?? READY_WARN_MS;
  const deadlineMs = options.readyTimeoutMs ?? READY_TIMEOUT_MS;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  return new Promise<LocalLink>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    // Install the Chord link before the socket's first hello frame arrives.
    const link = webSocketLink(webSocketLike(socket));
    let openedOk = false;
    let closedByUs = false;
    let lostNotified = false;
    let settled = false;
    let browser: ReturnType<typeof createHost> | undefined;
    const lostListeners = new Set<(error?: unknown) => void>();
    const notifyLost = (error?: unknown) => {
      if (!openedOk || closedByUs || lostNotified) return;
      lostNotified = true;
      for (const listener of lostListeners) listener(error);
    };
    socket.addEventListener("close", notifyLost);
    const warning = setTimeout(() => {
      if (!settled)
        warn(`[connection] the localhost host is still not ready after ${String(warnMs)}ms`);
    }, warnMs);
    const deadline = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearTimeout(warning);
      socket.close();
      closeQuietly(browser);
      reject(new ReadinessTimeoutError(deadlineMs));
    }, deadlineMs);
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(warning);
      clearTimeout(deadline);
      socket.close();
      closeQuietly(browser);
      reject(error);
    };
    const opened = new Promise<void>((resolveOpen, rejectOpen) => {
      socket.addEventListener("open", () => resolveOpen(), { once: true });
      socket.addEventListener(
        "error",
        () => rejectOpen(new Error(`backend is not listening on ws://127.0.0.1:${port}`)),
        { once: true },
      );
    });

    void (async () => {
      try {
        await opened;
        openedOk = true;
        const host = createHost({
          onError: (error) => console.error("[connection] chord client error", error.kind, error),
        });
        browser = host;
        await host.load([], BACKGROUND_CONTEXT);
        host.connect(link, { principal: LOCAL_PRINCIPAL }, BACKGROUND_CONTEXT);
        const healthHandle = await host.get(HostHealth, {}, BACKGROUND_CONTEXT);
        let status = healthHandle.status.value;
        let runtime: RuntimeHandles | null = null;
        let epoch = 0;
        let stopped = false;
        const changes = new Set<() => void>();
        let stopHealth: (() => void) | undefined;
        const publish = () => {
          for (const listener of changes) listener();
        };
        const release = (handles: RuntimeHandles | null) => {
          handles?.directory.release();
          handles?.workspaces.release();
          handles?.settings.release();
          handles?.schedule.release();
          handles?.lsp.release();
        };
        const acquire = async (generation: string, ticket: number) => {
          const held: { release(): void }[] = [];
          try {
            const directory = await host.get(Directory, {}, BACKGROUND_CONTEXT);
            held.push(directory);
            const workspaces = await host.get(Workspaces, {}, BACKGROUND_CONTEXT);
            held.push(workspaces);
            const settings = await host.get(Settings, {}, BACKGROUND_CONTEXT);
            held.push(settings);
            const schedule = await host.get(Schedule, {}, BACKGROUND_CONTEXT);
            held.push(schedule);
            const lsp = await host.get(Lsp, {}, BACKGROUND_CONTEXT);
            held.push(lsp);
            if (
              stopped ||
              ticket !== epoch ||
              status.kind !== "ready" ||
              status.generation !== generation
            ) {
              for (const item of held) item.release();
              return;
            }
            runtime = { generation, directory, workspaces, settings, schedule, lsp };
            publish();
          } catch (error) {
            for (const item of held) item.release();
            // The host may seal between health publication and a grant. The next health
            // transition retries acquisition; neither the socket nor Recover is replayed.
            if (!stopped && ticket === epoch && terminalConnectionFailure(error)) {
              notifyLost(error);
              socket.close();
            }
          }
        };
        const updateHealth = (next: HostHealthView) => {
          if (stopped) return;
          const changed = status.generation !== next.generation || status.kind !== next.kind;
          status = next;
          if (changed || (next.kind !== "ready" && runtime !== null)) {
            epoch += 1;
            release(runtime);
            runtime = null;
            publish();
            if (next.kind === "ready") void acquire(next.generation, epoch);
          }
          if (!changed) publish();
        };
        // First state is already available without waiting on any runtime grant.
        if (status.kind === "ready") void acquire(status.generation, epoch);
        void healthHandle.status
          .watch(BACKGROUND_CONTEXT)
          .then((watch) => {
            if (stopped) {
              void watch.stop();
              return;
            }
            stopHealth = () => {
              void watch.stop();
            };
            if (watch.value !== status) updateHealth(watch.value);
            watch.start(async (call) => {
              if (call.kind === "value") updateHealth(call.value);
            });
          })
          .catch(() => {
            if (!stopped) socket.close();
          });
        const result: LocalLink = {
          healthHandle,
          browser: host,
          health: () => status,
          runtime: () => runtime,
          onChange(listener) {
            changes.add(listener);
            return () => {
              changes.delete(listener);
            };
          },
          session(id) {
            return host.get(Session, { id }, BACKGROUND_CONTEXT);
          },
          onLost(listener) {
            lostListeners.add(listener);
            return () => {
              lostListeners.delete(listener);
            };
          },
          close() {
            if (stopped) return;
            stopped = true;
            closedByUs = true;
            epoch += 1;
            stopHealth?.();
            release(runtime);
            runtime = null;
            healthHandle.release();
            void host.close(BACKGROUND_CONTEXT).catch(() => {});
            socket.close();
          },
        };
        if (settled) {
          result.close();
          return;
        }
        settled = true;
        clearTimeout(warning);
        clearTimeout(deadline);
        resolve(result);
      } catch (error) {
        fail(error);
      }
    })();
  });
}
