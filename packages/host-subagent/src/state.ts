/**
 * The durable child descriptor: the provider, label, parent and depth a child session
 * was created with. Upstream's subagent/descriptor session event is log-only; the local
 * equivalent is a latest-only conversation document so the host can read the mode
 * without parsing the transcript.
 */

import { defineDoc, type ConversationId, type Harness } from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { SubagentProviderName } from "./types.js";

/** The durable facts one child session records about its delegation. */
export type SubagentState = {
  readonly provider: SubagentProviderName;
  /** The immutable display label the child was created with. */
  readonly label: string;
  /** The stable address name; absent on a child created before names existed. */
  readonly name?: string;
  readonly parentSession: string;
  readonly depth: number;
};

/** Latest-only, fork copies the current value; the app writes it in the creating window. */
export const SubagentDoc = defineDoc<SubagentState>({
  kind: "da.subagent",
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ provider: "spawn", label: "", parentSession: "", depth: 0 }),
});

type Runtime = Awaited<ReturnType<typeof Harness.open>>;
type Context = Parameters<ExecutionEnv["exists"]>[1];

/**
 * The one writer of the child descriptor: the app's child factory records the provider,
 * label, parent and depth in the creating window. The owner of `da.subagent` is this
 * module; the app never opens the document token.
 */
export async function writeSubagentState(
  runtime: Runtime,
  id: ConversationId,
  state: SubagentState,
  context: Context,
): Promise<void> {
  await runtime.commit(async (tx) => {
    const draft = await tx.doc(SubagentDoc, id);
    draft.provider = state.provider;
    draft.label = state.label;
    if (state.name === undefined) {
      // A descriptor written before names existed has no field; leave the document's
      // initial value untouched rather than persisting a generated name on a rewrite.
      delete draft.name;
    } else {
      draft.name = state.name;
    }
    draft.parentSession = state.parentSession;
    draft.depth = state.depth;
  }, context);
}

/** The stored descriptor, or undefined when the child has none. */
export async function readSubagentState(
  runtime: Runtime,
  id: ConversationId,
  context: Context,
): Promise<SubagentState | undefined> {
  const value = await runtime.snapshot(SubagentDoc, id, context);
  if (value === undefined) return undefined;
  return {
    provider: value.provider === "fork" ? "fork" : "spawn",
    label: typeof value.label === "string" ? value.label : "",
    ...(typeof value.name === "string" && value.name.length > 0 ? { name: value.name } : {}),
    parentSession: typeof value.parentSession === "string" ? value.parentSession : "",
    depth: typeof value.depth === "number" ? value.depth : 0,
  };
}
