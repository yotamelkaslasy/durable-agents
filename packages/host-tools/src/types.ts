import type { ExecutionEnv } from "@earendil-works/pi-durable/env";

/**
 * The JSON value a tool result's `details` channel carries. Chord declares it and
 * pi-durable's result types reference it; this package restates it structurally so it
 * does not import Chord (the transport seam the app owns).
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** The invocation context pi-durable's document and env methods take. */
export type ToolContext = Parameters<ExecutionEnv["exists"]>[1];

/**
 * The app's Chord `awaitWithContext` helper: wait for one decision, cancelled only
 * when the tool's own context is cancelled. `openHost` passes its own wrapper so this
 * package does not import Chord.
 */
export type WaitForDecision = <T>(pending: Promise<T>, context: ToolContext) => Promise<T>;
