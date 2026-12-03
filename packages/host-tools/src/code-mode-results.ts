import { defineDoc, defineDocFamily, type ToolRegistration } from "@earendil-works/pi-durable";
import type { JsonValue } from "./types.js";
import { isToolPark } from "./tool-park.js";

/** Marker and observations retire with the parent tool, after its result commits. */
const CodeModeResultsDoc = defineDoc<{ active: boolean }>({
  kind: "da.codemode-results",
  version: 1,
  scope: "task",
  initial: () => ({ active: true }),
  checkpointWhen: () => false,
});

type Observation = { args?: string; output?: string; details?: JsonValue };
const CodeModeResultDoc = defineDocFamily<Observation, null>({
  kind: "da.codemode-result",
  version: 1,
  scope: "task",
  family: true,
  initial: () => ({}),
  checkpointWhen: () => false,
});

/**
 * Whether a Pi call id names a nested Code Mode call. The agent's own top-level call has no
 * `/`; a script's nested call does. The predicate is exported so both result wraps and the
 * loop check share one rule for the id shape Pi mints.
 */
export function isNestedToolCall(callId: string): boolean {
  return callId.includes("/");
}

/** Capture only the composed boundary's result, never raw tool output or VM prints. */
export function withNestedResultObservation(tool: ToolRegistration): ToolRegistration {
  return {
    ...tool,
    async execute(args, api, context) {
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      if (!isNestedToolCall(api.callId)) return result;
      const task = await api.getTask(api.taskId, context);
      const parent = task?.owner;
      if (parent === undefined) return result;
      const marker = await api.snapshot(CodeModeResultsDoc, parent, context);
      if (marker === undefined) return result;
      // Output omitted by the tool means the already bounded retained output. Images
      // are not converted to fake text; mixed results retain their actual text blocks.
      const textBlocks = result.output?.filter((block) => block.type === "text");
      const output =
        result.output === undefined
          ? api.retainedOutput().text
          : textBlocks?.length === 0 && result.output.length > 0
            ? undefined
            : textBlocks?.map((block) => block.text).join("");
      await api.commit(async (tx) => {
        const observation = await tx.doc(CodeModeResultDoc, parent, api.callId, null);
        // Pi's display args can be cut in the middle of JSON. Keep the actual
        // validated execution arguments so nested cards can decode their input.
        observation.args = JSON.stringify(args);
        if (output !== undefined) observation.output = output;
        if (result.details !== undefined) observation.details = result.details;
      }, context);
      return result;
    },
  };
}

/** Enrich Pi's own call list before the parent tool-result entry is committed. */
export function withCodeModeResults(tool: ToolRegistration): ToolRegistration {
  return {
    ...tool,
    async execute(args, api, context) {
      await api.commit(async (tx) => {
        await tx.doc(CodeModeResultsDoc, api.taskId);
      }, context);
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      const details = result.details;
      if (details === null || typeof details !== "object" || Array.isArray(details)) return result;
      const recorded = details["calls"];
      if (!Array.isArray(recorded)) return result;
      const calls = await Promise.all(
        recorded.map(async (call) => {
          if (call === null || typeof call !== "object" || Array.isArray(call)) return call;
          const id = call["id"];
          if (typeof id !== "number" && typeof id !== "string") return call;
          const observation = await api.snapshot(
            CodeModeResultDoc,
            api.taskId,
            `${api.callId}/c${id}`,
            context,
          );
          return observation === undefined ? call : { ...call, ...observation };
        }),
      );
      return { ...result, details: { ...details, calls } };
    },
  };
}
