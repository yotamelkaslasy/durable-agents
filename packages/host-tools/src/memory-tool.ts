import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import {
  type MemoryWriteResult,
  type MemoryWriter,
  validateOperations,
  MemoryError,
  MemoryOverflowError,
  isMemoryStore,
  renderMemoryStore,
  storeUsage,
} from "@durable-agents/host-memory";
import { Type } from "typebox";
import type { MemoryStore } from "@durable-agents/host-memory";
import { textOutput } from "./text-output.js";

/** The bounded memory store each operation targets: agent-notes or user-profile. */
const memoryStoreSchema = Type.String({
  description:
    "The bounded memory store: agent-notes (session notes) or user-profile (persistent user facts).",
});

const memoryOperationSchema = Type.Union([
  Type.Object({
    kind: Type.Literal("add"),
    entry: Type.String({ description: "The entry to append to the store." }),
  }),
  Type.Object({
    kind: Type.Literal("replace"),
    substring: Type.String({ description: "The substring the unique target entry must contain." }),
    content: Type.String({ description: "Replacement text for the uniquely matched entry." }),
  }),
  Type.Object({
    kind: Type.Literal("remove"),
    substring: Type.String({
      description: "The substring that uniquely identifies the entry to remove.",
    }),
  }),
]);

export const memoryParameters = Type.Object({
  store: memoryStoreSchema,
  operations: Type.Optional(
    Type.Array(memoryOperationSchema, {
      description:
        "Ordered operations to apply; an empty array lists the store without changing it.",
    }),
  ),
});

const memoryOutputSchema = Type.Object({
  store: Type.String(),
  usedChars: Type.Number(),
  capChars: Type.Number(),
  usagePct: Type.Number(),
  /** Operations this call applied; `0` for a listing. */
  operationsApplied: Type.Number(),
  /** The store's present entries; `[]` after a write (the output text describes it). */
  entries: Type.Array(Type.String()),
});

export interface MemoryToolOptions {
  readonly writer: MemoryWriter;
  /**
   * Called after a successful batch with the store's rendered snapshot. The host commits
   * it as the store's prompt record, so the next request renders the record, not the file.
   * A failure here does not undo the write; it is reported as a diagnostic.
   */
  readonly onWritten?:
    | ((rendered: string, store: MemoryStore, conversationId: string) => Promise<void>)
    | undefined;
}

/** The host's memory capability: the store writer plus the prompt-record admission. */
export interface MemoryToolSeam {
  readonly writer: MemoryWriter;
  readonly onWritten?: MemoryToolOptions["onWritten"] | undefined;
}

function usageLine(result: MemoryWriteResult): string {
  const noun = result.operationsApplied === 1 ? "operation" : "operations";
  return (
    `${result.operationsApplied} ${noun} applied to "${result.store}": ` +
    `${result.usedChars} / ${result.capChars} chars (${result.usagePct}%)`
  );
}

export function createMemoryTool(
  options: MemoryToolOptions,
): ToolRegistration<typeof memoryParameters> {
  const caps = options.writer.caps;
  return defineTool({
    name: "memory",
    description:
      "The bounded two-store memory for this session: `agent-notes` holds the session's " +
      `notes (capped at ${caps.agentNotesCap} characters), \`user-profile\` holds persistent ` +
      `user facts (capped at ${caps.userProfileCap} characters). A batch of ` +
      "`add` / `replace` / `remove` operations applies atomically under the store's hard " +
      "cap; an overflowing batch writes nothing and names the overage. Calling with no " +
      "operations lists the store as a frozen snapshot with a usage header.",
    parameters: memoryParameters,
    structuredOutputSchema: memoryOutputSchema,
    // Pi calls `execute(args, api)`; the host binds the conversation context before the
    // call, so `api.conversationId` names the session the record belongs to.
    async execute(args, api) {
      const store = args.store;
      if (!isMemoryStore(store)) {
        throw new Error(
          `memory: unknown store "${store}". Choose "agent-notes" or "user-profile".`,
        );
      }
      const writer = options.writer;
      try {
        const current = await writer.read(store);
        const operations = args.operations;
        if (operations === undefined || operations.length === 0) {
          const usage = storeUsage(store, current, caps);
          return {
            output: textOutput(renderMemoryStore(store, current, caps)),
            structuredOutput: {
              store,
              usedChars: usage.used,
              capChars: usage.cap,
              usagePct: usage.pct,
              operationsApplied: 0,
              entries: [...current],
            },
          };
        }
        // The batch is validated against the pre-write store, then applied and rendered
        // by the writer in one atomic step; a rejected batch writes nothing.
        const problems = validateOperations(operations, store, current);
        if (problems.length > 0) {
          throw new MemoryError(problems.map((problem) => problem.message).join("; "));
        }
        const result = await writer.apply(operations, store);
        // The batch is durable; the prompt record follows in the same call. A failed
        // admission is the host's to report: the store stays written and the next write
        // (or the guard) re-admits, so the tool result is still a success.
        if (options.onWritten !== undefined) {
          try {
            await options.onWritten(result.rendered, store, String(api.conversationId));
          } catch (error) {
            api.diagnostic({
              severity: "warn",
              code: "memory_record_failed",
              message: `memory written but its prompt record was not admitted: ${
                error instanceof Error ? error.message : String(error)
              }`,
            });
          }
        }
        return {
          output: textOutput(usageLine(result)),
          structuredOutput: {
            store,
            usedChars: result.usedChars,
            capChars: result.capChars,
            usagePct: result.usagePct,
            operationsApplied: result.operationsApplied,
            entries: [],
          },
        };
      } catch (error) {
        // A store failure is the model's to act on: state it as the tool's error text,
        // never as a host fault. Anything else is a real fault and propagates.
        if (error instanceof MemoryError || error instanceof MemoryOverflowError) {
          throw new Error(error.message);
        }
        throw error;
      }
    },
  });
}
