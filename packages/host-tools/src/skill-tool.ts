import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { isSkillName, renderSkillContent, type Skills } from "@durable-agents/host-skills";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";

/**
 * `skill`: load one skill's full instructions. The only model path into a skill
 * body; the catalog section advertises names and descriptions only.
 *
 * Upstream's contract, ported exactly: validate the kebab-case name, resolve the
 * summary and check the invocation policy before loading (a denied candidate is
 * never read), load the full definition (never cached, so body edits are visible
 * on the next call), re-check the policy on the loaded definition, and render
 * the canonical `<skill_content>` block. A read-only loader: it is not in the
 * permission gate or the plan-mode write hold, and its result rides the boundary.
 */

const SKILL_TOOL_DESCRIPTION =
  "Load the full instructions for a skill. Call it before acting on a task that names " +
  "or clearly matches a skill in the session skill catalog.";

const skillParameters = Type.Object({
  name: Type.String({
    description: "The exact skill name from the available skills list.",
  }),
});

/** The canonical value programs receive: exactly the loader's `details` shape. */
const skillOutputSchema = Type.Object({
  name: Type.String(),
  provider: Type.String(),
  path: Type.Optional(Type.String()),
});

function unknownSkill(name: string): Error {
  return new Error(`skill "${name}" is unknown or no longer available`);
}

function notModelInvocable(name: string): Error {
  return new Error(`skill "${name}" is not available for model invocation`);
}

export function createSkillTool(skills: Skills): ToolRegistration<typeof skillParameters> {
  return defineTool({
    name: "skill",
    description: SKILL_TOOL_DESCRIPTION,
    parameters: skillParameters,
    structuredOutputSchema: skillOutputSchema,
    async execute(args, api) {
      const requested = args.name;
      if (!isSkillName(requested)) {
        throw new Error(`invalid skill name "${args.name}"`);
      }
      // The call environment carries the same resolved cwd the prompt section used;
      // undefined reads the user-level roots alone.
      const cwd = api.env?.cwd;
      const lookup = cwd === undefined ? {} : { cwd };
      const snapshot = await skills.snapshot(lookup);
      const summary = snapshot.skills.find((skill) => skill.name === args.name);
      if (summary === undefined) throw unknownSkill(args.name);
      if (!summary.invocation.modelInvocable) throw notModelInvocable(args.name);
      const definition = await skills.get(args.name, lookup);
      if (definition === undefined) throw unknownSkill(args.name);
      if (!definition.invocation.modelInvocable) throw notModelInvocable(args.name);
      // The curator's one use signal: a model-initiated load through this tool. A failed
      // counter write must never fail the load, and no other read path (catalog render,
      // `/name` invocation, preview dialog) records anything.
      try {
        await skills.usage?.recordUse(args.name);
      } catch {
        // The sidecar is bookkeeping, not a gate.
      }
      const details = {
        name: definition.name,
        provider: definition.provider,
        ...(definition.path === undefined ? {} : { path: definition.path }),
      };
      return {
        output: textOutput(renderSkillContent(definition)),
        structuredOutput: details,
        details,
      };
    },
  });
}
