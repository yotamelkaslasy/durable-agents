import {
  CHORD_PORT,
  Directory,
  HostHealth,
  LOCAL_PRINCIPAL,
  Lsp,
  Schedule,
  Session,
  Settings,
  Workspaces,
  type HostHealthView,
} from "@durable-agents/contracts";
import { ChordError, type WebSocketLike } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  openLocalLink,
  READY_TIMEOUT_MS,
  READY_WARN_MS,
  ReadinessTimeoutError,
  terminalConnectionFailure,
} from "./connect.js";

const GEN1 = "8a8476b4-57da-4b41-9562-4e18bb5b23c9";
const GEN2 = "091e8ec7-41ea-425d-b2f5-fc7f8493c13e";
const failure = {
  code: "HOST_RUNTIME_FAILED",
  field: "runtime",
  diagnostic: "Runtime failed.",
} as const;

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static opens = true;
  readonly url: string;
  readonly readyState = 0;
  binaryType = "blob";
  readonly close = vi.fn();
  constructor(url: string | URL) {
    this.url = String(url);
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type: string, listener: () => void): void {
    if (type === "open" && FakeWebSocket.opens) queueMicrotask(listener);
  }
}
const chord = vi.hoisted(() => ({
  createHost: vi.fn<(options: unknown) => unknown>(),
  webSocketLink: vi.fn<(socket: unknown) => unknown>(),
}));
vi.mock("@earendil-works/chord", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@earendil-works/chord")>();
  return { ...actual, createHost: chord.createHost, webSocketLink: chord.webSocketLink };
});

type Granted = { release: ReturnType<typeof vi.fn> };
type Browser = {
  load: ReturnType<typeof vi.fn>;
  connect: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

describe("openLocalLink", () => {
  let browser: Browser;
  let health: HostHealthView;
  let notify: ((health: HostHealthView) => void) | undefined;
  let healthHandle: Granted & {
    status: { value: HostHealthView; watch: ReturnType<typeof vi.fn> };
  };
  let grants: Map<unknown, Granted>;
  const settle = async () => {
    for (let i = 0; i < 15; i++) await Promise.resolve();
  };
  beforeEach(() => {
    FakeWebSocket.instances = [];
    FakeWebSocket.opens = true;
    vi.stubGlobal("WebSocket", FakeWebSocket);
    health = { kind: "ready", generation: GEN1 };
    notify = undefined;
    healthHandle = {
      release: vi.fn(),
      status: {
        get value() {
          return health;
        },
        watch: vi.fn(async () => ({
          get value() {
            return health;
          },
          start: (listener: (call: { kind: "value"; value: HostHealthView }) => Promise<void>) => {
            notify = (value) => {
              void listener({ kind: "value", value });
            };
          },
          stop: vi.fn(async () => {}),
        })),
      },
    };
    grants = new Map(
      [Directory, Workspaces, Settings, Schedule, Lsp].map((type) => [type, { release: vi.fn() }]),
    );
    browser = {
      load: vi.fn(async () => ({ failed: [] })),
      connect: vi.fn(),
      get: vi.fn(async (type: unknown) =>
        type === HostHealth
          ? healthHandle
          : type === Session
            ? { release: vi.fn() }
            : grants.get(type),
      ),
      close: vi.fn(async () => {}),
    };
    chord.createHost.mockReset();
    chord.webSocketLink.mockReset();
    chord.createHost.mockReturnValue(browser);
    chord.webSocketLink.mockReturnValue({ link: "localhost" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opens health before runtime grants on the existing localhost socket", async () => {
    const link = await openLocalLink();
    await settle();
    expect(FakeWebSocket.instances[0]?.url).toBe(`ws://127.0.0.1:${CHORD_PORT}`);
    expect(chord.createHost).toHaveBeenCalledTimes(1);
    expect(browser.load).toHaveBeenCalledWith([], expect.anything());
    expect(browser.connect).toHaveBeenCalledWith(
      { link: "localhost" },
      { principal: LOCAL_PRINCIPAL },
      expect.anything(),
    );
    const socket = chord.webSocketLink.mock.calls[0]?.[0] as WebSocketLike;
    expect(socket.readyState).toBe(0);
    expect(browser.get.mock.calls[0]?.[0]).toBe(HostHealth);
    for (const remote of [Directory, Workspaces, Settings, Schedule, Lsp])
      expect(browser.get).toHaveBeenCalledWith(remote, {}, expect.anything());
    expect(link.runtime()?.generation).toBe(GEN1);
    const session = await link.session("42");
    expect(browser.get).toHaveBeenCalledWith(Session, { id: "42" }, expect.anything());
    expect(session).toBeDefined();
    link.close();
    link.close();
    expect(healthHandle.release).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledWith(BACKGROUND_CONTEXT);
  });

  it("resolves an unavailable health connection without waiting for runtime grants", async () => {
    health = { kind: "unavailable", generation: GEN1, failure, recoveryAllowed: false };
    const link = await openLocalLink();
    expect(link.health()).toEqual(health);
    expect(link.runtime()).toBeNull();
    expect(browser.get).toHaveBeenCalledTimes(1);
    link.close();
  });

  it("retires every old grant and acquires all again on a same-socket UUID change", async () => {
    const link = await openLocalLink();
    await settle();
    const initial = link.runtime();
    expect(initial).not.toBeNull();
    health = { kind: "unavailable", generation: GEN1, failure, recoveryAllowed: false };
    notify?.(health);
    expect(link.runtime()).toBeNull();
    for (const held of grants.values()) expect(held.release).toHaveBeenCalledTimes(1);
    health = { kind: "ready", generation: GEN2 };
    notify?.(health);
    await settle();
    expect(link.runtime()?.generation).toBe(GEN2);
    expect(link.runtime()).not.toBe(initial);
    expect(chord.createHost).toHaveBeenCalledTimes(1);
    link.close();
    for (const held of grants.values()) expect(held.release).toHaveBeenCalledTimes(2);
  });

  it("does not make unavailable runtime grants part of the health readiness deadline", async () => {
    vi.useFakeTimers();
    browser.get.mockImplementation(async (type: unknown) =>
      type === HostHealth ? healthHandle : new Promise(() => {}),
    );
    const link = await openLocalLink(CHORD_PORT, { warn: vi.fn(), readyTimeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(100);
    expect(link.health().kind).toBe("ready");
    expect(link.runtime()).toBeNull();
    link.close();
  });

  it("keeps a failed health grant terminal and closes the host", async () => {
    const refusal = new ChordError({ code: "contract_mismatch", message: "wrong contract" });
    browser.get.mockRejectedValueOnce(refusal);
    await expect(openLocalLink()).rejects.toBe(refusal);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it("warns on a slow physical connection and times out the missing health grant", async () => {
    vi.useFakeTimers();
    FakeWebSocket.opens = false;
    const warn = vi.fn();
    const rejected = expect(openLocalLink(CHORD_PORT, { warn })).rejects.toBeInstanceOf(
      ReadinessTimeoutError,
    );
    await vi.advanceTimersByTimeAsync(READY_WARN_MS);
    expect(warn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS - READY_WARN_MS);
    await rejected;
    expect(FakeWebSocket.instances[0]?.close).toHaveBeenCalledTimes(1);
  });
});

describe("terminalConnectionFailure", () => {
  it("latches only contract and authorization refusals", () => {
    expect(
      terminalConnectionFailure(new ChordError({ code: "contract_mismatch", message: "wrong" }))
        ?.code,
    ).toBe("contract_mismatch");
    expect(
      terminalConnectionFailure(new ChordError({ code: "forbidden", message: "denied" }))?.code,
    ).toBe("forbidden");
    expect(
      terminalConnectionFailure(new ChordError({ code: "unavailable", message: "runtime" })),
    ).toBeUndefined();
    expect(terminalConnectionFailure(new ReadinessTimeoutError(10))).toBeUndefined();
  });
});
