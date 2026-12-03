import { defineDoc, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";

/** The child's committed instruction-file composition decision, never model-visible text. */
export const INSTRUCTION_POLICY_KIND = "da.instruction-policy";

type InstructionPolicyState = { omit: boolean };

const InstructionPolicyDoc = defineDoc<InstructionPolicyState>({
  kind: INSTRUCTION_POLICY_KIND,
  version: 1,
  checkpointWhen: () => false,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ omit: false }),
});

/** A present but malformed decision cannot silently turn an isolated child into an inheriting one. */
export class InstructionPolicyInvalidError extends Error {
  readonly code = "INSTRUCTION_POLICY_INVALID";

  constructor() {
    super(`${INSTRUCTION_POLICY_KIND} has an invalid omit field; expected a boolean`);
    this.name = "InstructionPolicyInvalidError";
  }
}

/** Absence is legacy inheritance; a fork starts at the non-omitting initial value. */
export async function readInstructionPolicy(
  runtime: Pick<SessionRuntime, "snapshot">,
  id: ConversationId,
  context: SessionContext,
): Promise<"inherit" | "omit"> {
  const value = await runtime.snapshot(InstructionPolicyDoc, id, context);
  if (value === undefined) return "inherit";
  if (typeof value !== "object" || value === null || typeof value.omit !== "boolean") {
    throw new InstructionPolicyInvalidError();
  }
  return value.omit ? "omit" : "inherit";
}

/** Called only for an opted-in child, before publication and the first submit. */
export async function writeOmitInstructionPolicy(
  source: { commit<T>(change: (tx: Tx) => T | Promise<T>, context: SessionContext): Promise<T> },
  id: ConversationId,
  context: SessionContext,
): Promise<void> {
  await source.commit(async (tx) => {
    const draft = await tx.doc(InstructionPolicyDoc, id);
    draft.omit = true;
  }, context);
}
