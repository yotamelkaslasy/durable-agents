import { awaitWithContext, type Context } from "@earendil-works/chord/context";

/**
 * Wait for one decision, cancelled only when the tool's own context is cancelled.
 *
 * Chord's context helper stays in the app: `@durable-agents/host-interaction` is a
 * host package and does not import Chord, so the broker hands back a plain promise
 * and the waiting tool owns the cancellation semantics.
 */
export function waitForDecision<T>(pending: Promise<T>, context: Context): Promise<T> {
  return awaitWithContext(pending, context);
}
