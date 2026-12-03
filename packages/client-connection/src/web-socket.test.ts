import type { WebSocketLike } from "@earendil-works/chord";
import { describe, expect, it, vi } from "vite-plus/test";

import { webSocketLike } from "./web-socket.js";

type SocketEvent = "open" | "close" | "error" | "message";
type MessageEventLike = { readonly data: unknown };
type Listener = (() => void) | ((event: MessageEventLike) => void);

/** The part of the DOM socket the adapter touches; the cast is confined to this test. */
class FakeSocket {
  readyState = 0;
  binaryType = "blob";
  readonly sent: Uint8Array<ArrayBuffer>[] = [];
  readonly close = vi.fn(() => {
    this.readyState = 3;
  });
  readonly listeners = new Map<SocketEvent, Set<Listener>>();

  send(data: Uint8Array<ArrayBuffer>): void {
    this.sent.push(data);
  }

  addEventListener(type: SocketEvent, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: SocketEvent, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  emitOpen(): void {
    for (const listener of this.listeners.get("open") ?? []) {
      (listener as () => void)();
    }
  }

  emitMessage(data: unknown): void {
    for (const listener of this.listeners.get("message") ?? []) {
      (listener as (event: MessageEventLike) => void)({ data });
    }
  }
}

function fakeLink(): { socket: FakeSocket; link: WebSocketLike } {
  const socket = new FakeSocket();
  return { socket, link: webSocketLike(socket as unknown as WebSocket) };
}

describe("webSocketLike", () => {
  it("forwards the socket's state, binary type, send and close", () => {
    const { socket, link } = fakeLink();
    expect(link.readyState).toBe(0);
    expect(link.binaryType).toBe("blob");

    link.binaryType = "arraybuffer";
    expect(socket.binaryType).toBe("arraybuffer");

    const bytes = new Uint8Array([1, 2, 3]);
    link.send(bytes);
    expect(socket.sent).toEqual([bytes]);

    link.close();
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(link.readyState).toBe(3);
  });

  it("refuses a binaryType the browser socket cannot carry", () => {
    const { socket, link } = fakeLink();
    expect(() => {
      link.binaryType = "text";
    }).toThrow(TypeError);
    expect(socket.binaryType).toBe("blob");
  });

  it("passes listeners through unchanged so removal matches the added function", () => {
    const { socket, link } = fakeLink();
    const messages: unknown[] = [];
    const onMessage = (event: MessageEventLike): void => {
      messages.push(event.data);
    };
    link.addEventListener("message", onMessage);
    socket.emitMessage("hello");
    expect(messages).toEqual(["hello"]);
    link.removeEventListener("message", onMessage);
    socket.emitMessage("gone");
    expect(messages).toEqual(["hello"]);

    const onOpen = vi.fn();
    link.addEventListener("open", onOpen);
    socket.emitOpen();
    expect(onOpen).toHaveBeenCalledTimes(1);
    link.removeEventListener("open", onOpen);
    socket.emitOpen();
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
