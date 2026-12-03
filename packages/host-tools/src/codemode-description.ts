import type { ToolRegistration } from "@earendil-works/pi-durable";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import { Type } from "typebox";
import { objectSchema, objectSchemaParts } from "@durable-agents/contracts";

/**
 * The Run Code row's model-written title, added to Pi's `codemode` tool.
 *
 * The pinned tool's schema is one open object with a single required `code` string
 * (`@earendil-works/pi-durable@1.5.2` `dist/codemode/codemode.js:55`), so a collapsed
 * `codemode` row can only say `Run Code · 3 calls`. DSH's code row says what the program
 * is for because its `run_code` tool takes a required `description`
 * (`deepseek-harness` `packages/core/tool-executor-ptc/src/ptc.ts:102-112,361-368`) and
 * the row's summary is that argument
 * (`packages/client/ui-tool/src/client/tool/models/tool-call-model.ts:251-257`). This
 * wrap ports the argument. The host's job-tracking wrap already adds the same required
 * field to `bash` (`packages/host-jobs/src/tracking.ts:258-339`), where the shell row
 * reads it as its summary.
 *
 * The field and the pinned grammar declaration cannot coexist: `codemode` declares an
 * OpenAI Lark grammar for its one required `code` property (`codemode.js:69`), while
 * pi-ai's grammar inference requires exactly one required string property
 * (`@earendil-works/pi-ai@1.5.2` `dist/api/constrained-sampling.js:173-190,216-241`).
 * A declared-but-unsatisfiable grammar throws while the request is built. This host
 * configures the OpenRouter provider only (`apps/backend/src/openrouter.ts`), and no
 * OpenRouter catalog model sets `supportsOpenAIGrammarTools`
 * (`dist/providers/data/openrouter.json`), so the declaration is inert here; it is
 * dropped rather than left to break the first grammar-capable route. Restoring
 * raw-code grammar sampling needs a different title carrier (an optional field, or a
 * first-line convention inside `code`); the owning Agent Note records that condition.
 */

/**
 * The `description` field's model-facing copy, DSH's `run_code` text verbatim
 * (`packages/core/tool-executor-ptc/src/ptc.ts:107-112`). The field is required, so a
 * model that omits it gets a normal validation error and retries rather than running an
 * untitled script.
 */
const DESCRIPTION_FIELD = Type.String({
  description:
    "Clear, concise description of what this program does in active voice, 5-10 words " +
    '(shown in the UI). Examples: "Count TODO markers across packages"; ' +
    '"Read failing test and its fixture"; "Rename config key in every cordis.yml".',
});

/**
 * Add the required `description` argument to Pi's `codemode` tool and drop its grammar
 * declaration.
 *
 * The schema is rebuilt as ONE flat object, never an intersection: an intersection hides
 * `properties` and `required` from the model, which can then emit a call validation refuses
 * (the shell wrappers pin the same rule). `description` is appended after the tool's own
 * fields, so `code` keeps the pinned order. A non-object schema is returned unchanged: the
 * pinned composition test fails on drift instead of dropping Code Mode or inventing a
 * field shape.
 * @param tool - the pinned `codemode` registration, or any tool this wrap is listed for.
 * @returns the same registration with the model-facing title field, or `tool` unchanged.
 */
export function withCodeModeDescription(tool: ToolRegistration): ToolRegistration {
  if (tool.name !== CODEMODE_TOOL_NAME) return tool;
  const parts = objectSchemaParts(tool.parameters);
  if (parts === undefined) return tool;
  // Omitted by destructuring, not set to `undefined`: `exactOptionalPropertyTypes` makes
  // an explicitly-undefined optional property an error, and the grammar's absence is the
  // point (see this module's header for why it cannot coexist with the field).
  const { constrainedSampling: _pinnedGrammar, ...withoutGrammar } = tool;
  return {
    ...withoutGrammar,
    parameters: objectSchema(
      { ...parts.properties, description: DESCRIPTION_FIELD },
      // The field stays last in the required list, after every field the tool declared.
      [...parts.required.filter((name) => name !== "description"), "description"],
    ),
  };
}
