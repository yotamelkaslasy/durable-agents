import type { PromptSection } from "@earendil-works/pi-durable";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";

/** Hide Pi's SDK when this request has no direct Code Mode offer. */
export function withCodeModeVisibility(section: PromptSection): PromptSection {
  return {
    ...section,
    render(input, context) {
      if (!input.agent.tools.some((tool) => tool.name === CODEMODE_TOOL_NAME)) return undefined;
      return section.render(input, context);
    },
  };
}
