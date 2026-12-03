import type { WebSocketLike } from "@earendil-works/chord";

/** The message event Chord's link reads: only `data` is part of its `WebSocketLike`. */
type MessageListener = (event: { readonly data: unknown }) => void;

/**
 * The DOM `WebSocket` as Chord's structural `WebSocketLike`. Both describe the same
 * EventTarget surface, but the DOM narrows `binaryType` to `"blob" | "arraybuffer"` and
 * overloads `addEventListener`, so the socket is not assignable as it stands. This wrapper
 * keeps the boundary typed: `binaryType` is validated rather than cast, and a listener is
 * passed through unchanged so `removeEventListener` removes the same function. Chord only
 * ever sets `binaryType = "arraybuffer"`.
 */
export function webSocketLike(socket: WebSocket): WebSocketLike {
  function addEventListener(type: "open" | "close" | "error", listener: () => void): void;
  function addEventListener(type: "message", listener: MessageListener): void;
  function addEventListener(
    ...args:
      | [type: "open" | "close" | "error", listener: () => void]
      | [type: "message", listener: MessageListener]
  ): void {
    const [type, listener] = args;
    if (type === "message") {
      socket.addEventListener("message", listener);
    } else {
      socket.addEventListener(type, listener);
    }
  }

  function removeEventListener(type: "open" | "close" | "error", listener: () => void): void;
  function removeEventListener(type: "message", listener: MessageListener): void;
  function removeEventListener(
    ...args:
      | [type: "open" | "close" | "error", listener: () => void]
      | [type: "message", listener: MessageListener]
  ): void {
    const [type, listener] = args;
    if (type === "message") {
      socket.removeEventListener("message", listener);
    } else {
      socket.removeEventListener(type, listener);
    }
  }

  return {
    get readyState() {
      return socket.readyState;
    },
    get binaryType() {
      return socket.binaryType;
    },
    set binaryType(value: string) {
      if (value !== "blob" && value !== "arraybuffer") {
        throw new TypeError(
          `the browser WebSocket cannot carry binaryType "${value}" (expected "arraybuffer" or "blob")`,
        );
      }
      socket.binaryType = value;
    },
    send(data: Uint8Array<ArrayBuffer>) {
      socket.send(data);
    },
    close() {
      socket.close();
    },
    addEventListener,
    removeEventListener,
  };
}
