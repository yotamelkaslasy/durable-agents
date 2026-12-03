import type { ToolRegistration } from "@earendil-works/pi-durable";
import { isToolPark } from "./tool-park.js";

/**
 * Promotes a tool's own `structuredOutput` into its committed `details` when the
 * tool has not already set one.
 *
 * pi-durable gives a tool three result channels: `output` (the model),
 * `structuredOutput` (programs that call the tool) and `details` (UIs). The
 * committed entry carries `details` and never `structuredOutput`, so a tool whose
 * meaningful result is its structured value — the shell tools' `exitCode`, for
 * example — would otherwise reach the page as only a diagnostic string. This
 * wrapper changes nothing the tool computed: it adds no field, drops no error and
 * never touches the model-facing `output`.
 *
 * The wrapper is total by construction: it cannot throw, because a throwing
 * wrapper drops its target tool from the agent
 * (`@earendil-works/pi-durable/dist/harness/agent.js:250-264`).
 */
export function withStructuredDetails(tool: ToolRegistration): ToolRegistration {
  return {
    ...tool,
    async execute(args, api, context) {
      // Called on the tool itself, so an implementation that uses `this` keeps it.
      const result = await tool.execute(args, api, context);
      if (isToolPark(result)) return result;
      if (result.structuredOutput === undefined || result.details !== undefined) return result;
      return { ...result, details: result.structuredOutput };
    },
  };
}
