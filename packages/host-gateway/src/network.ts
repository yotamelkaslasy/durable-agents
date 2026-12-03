import type { IncomingMessage, Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { WebSocketLike } from "@earendil-works/chord";
import type { WebSocket as WsSocket, WebSocketServer } from "ws";

export function isLoopback(request: IncomingMessage): boolean {
  const address = request.socket.remoteAddress;
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

/**
 * The hostnames the page is served from. The web app's port is configurable, so any port
 * is allowed.
 */
const LOCAL_ORIGIN_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A browser applies no same-origin policy to WebSockets, so the loopback peer check
 * alone would let any visited page open the socket and act as the local principal.
 * Accept an Origin only when it is the page on this machine; a request without one is a
 * non-browser local client (a test or a script), which the loopback check already covers.
 */
export function isAllowedOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  return LOCAL_ORIGIN_HOSTNAMES.has(url.hostname);
}

export function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
}

export function boundPort(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("gateway has no port");
  return (address as AddressInfo).port;
}

/** How long a closing peer has to answer the close handshake before its socket is cut. */
const CLOSE_GRACE_MS = 1_000;

/**
 * Stop the listener and close every connection. A browser answers the close handshake at
 * once; a frozen or non-browser peer may not, and ws would otherwise hold that socket for
 * its 30 s close timeout, so whatever is left is terminated after a short grace.
 */
export async function closeServer(server: Server, sockets: WebSocketServer): Promise<void> {
  const closed = new Promise<void>((resolve) => sockets.close(() => resolve()));
  for (const client of sockets.clients) client.close();
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  const grace = new Promise<void>((resolve) => {
    graceTimer = setTimeout(resolve, CLOSE_GRACE_MS);
  });
  await Promise.race([closed, grace]);
  if (graceTimer !== undefined) clearTimeout(graceTimer);
  for (const client of sockets.clients) client.terminate();
  server.closeAllConnections?.();
  await closed;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
/**
 * The `ws` server socket as Chord's structural `WebSocketLike`. Both describe the same
 * EventTarget surface with their own overloads, and Chord sets `binaryType = "arraybuffer"` so a
 * binary frame arrives as an `ArrayBuffer` (its link closes on anything else). A small wrapper keeps
 * the boundary typed instead of casting the whole socket away; the narrow assertions are where the
 * two libraries spell the same DOM shapes differently.
 */
export function webSocketLike(socket: WsSocket): WebSocketLike {
  const messageListener = (
    listener: (() => void) | ((event: { readonly data: unknown }) => void),
  ): ((event: { readonly data: unknown }) => void) =>
    listener as (event: { readonly data: unknown }) => void;
  return {
    get readyState() {
      return socket.readyState;
    },
    get binaryType() {
      return socket.binaryType;
    },
    set binaryType(value: string) {
      socket.binaryType = value as WsSocket["binaryType"];
    },
    send(data: Uint8Array<ArrayBuffer>) {
      socket.send(data);
    },
    close() {
      socket.close();
    },
    addEventListener(
      type: "open" | "close" | "error" | "message",
      listener: (() => void) | ((event: { readonly data: unknown }) => void),
    ) {
      if (type === "message") {
        socket.addEventListener("message", messageListener(listener));
      } else {
        socket.addEventListener(type, listener as () => void);
      }
    },
    removeEventListener(
      type: "open" | "close" | "error" | "message",
      listener: (() => void) | ((event: { readonly data: unknown }) => void),
    ) {
      if (type === "message") {
        socket.removeEventListener("message", messageListener(listener));
      } else {
        socket.removeEventListener(type, listener as () => void);
      }
    },
  };
}
