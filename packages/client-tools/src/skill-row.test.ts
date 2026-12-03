import { describe, expect, it } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import {
  SKILL_INSTRUCTIONS_LABEL,
  SKILL_LOAD_FAILED,
  SKILL_ROW_PREPARING,
  SKILL_ROW_TITLE,
  SKILL_TOOL_NAME,
  skillRowModel,
} from "./skill-row.js";

/**
 * The dedicated Skill row's model, ported from upstream's
 * `packages/client/ui-skill/tests/skill-row.client.spec.tsx:56-169` and retyped onto
 * `ToolCallView`: the four states, the JSON-name fallbacks, the instructions body and the
 * error/stopped summaries. The reference derives the state from a call/result slice; this
 * host records it, so the table below is the seam the suite pins.
 */

/** A committed call, with only the fields the row reads. */
function tool(overrides: Partial<ToolCallView> & Pick<ToolCallView, "rowState">): ToolCallView {
  return {
    id: "call-skill-1",
    name: "skill",
    input: JSON.stringify({ name: "editing-cordis-compositions" }),
    ...overrides,
  };
}

const LINES = "Follow the issue workflow.\nKeep project fields in sync.";

describe("skillRowModel", () => {
  it("names the wire tool and the ported copy", () => {
    expect(SKILL_TOOL_NAME).toBe("skill");
    expect(SKILL_ROW_TITLE).toBe("Skill");
    expect(SKILL_ROW_PREPARING).toBe("Preparing to load a skill");
    expect(SKILL_LOAD_FAILED).toBe("Skill load failed");
    expect(SKILL_INSTRUCTIONS_LABEL).toBe("Instructions");
  });

  it("prepares without a name, a body, or an announcement", () => {
    const model = skillRowModel(tool({ rowState: "preparing", input: "" }));
    expect(model.state).toBe("preparing");
    expect(model.summary).toBe(SKILL_ROW_PREPARING);
    expect(model.output).toBeNull();
    expect(model.expandable).toBe(false);
    expect(model.announcement).toBeNull();
  });

  it("keeps a running call compact, needs the name and hides its state sentence", () => {
    const model = skillRowModel(tool({ rowState: "running" }));
    expect(model.state).toBe("running");
    expect(model.name).toBe("editing-cordis-compositions");
    expect(model.summary).toBe("editing-cordis-compositions");
    expect(model.output).toBeNull();
    expect(model.expandable).toBe(false);
    // Upstream announces running through visually hidden copy; success never announces.
    expect(model.announcement).toBe("Loading skill");
  });

  it("discloses the exact recorded instructions once the call settles", () => {
    const model = skillRowModel(tool({ rowState: "ok", output: LINES }));
    expect(model.state).toBe("ok");
    expect(model.name).toBe("editing-cordis-compositions");
    expect(model.summary).toBe("editing-cordis-compositions");
    expect(model.output).toBe(LINES);
    expect(model.expandable).toBe(true);
    expect(model.isError).toBe(false);
    expect(model.announcement).toBeNull();
  });

  it("keeps the failure's first line in the summary and the full text behind the disclosure", () => {
    const model = skillRowModel(
      tool({ rowState: "error", output: "SkillError: missing resource\nCheck SKILL.md." }),
    );
    expect(model.state).toBe("error");
    expect(model.isError).toBe(true);
    expect(model.summary).toBe("SkillError: missing resource");
    expect(model.output).toBe("SkillError: missing resource\nCheck SKILL.md.");
    expect(model.expandable).toBe(true);
    expect(model.announcement).toBe(SKILL_LOAD_FAILED);
  });

  it("prefers the host's diagnostic sentence over the result text", () => {
    const model = skillRowModel(
      tool({
        rowState: "error",
        output: "the model-facing marker",
        diagnostics: [{ severity: "error", message: "  permission denied  " }],
      }),
    );
    expect(model.summary).toBe("permission denied");
    expect(model.output).toBe("the model-facing marker");
  });

  it("reads an interrupted diagnostic as stopped, not failed", () => {
    const model = skillRowModel(
      tool({
        rowState: "error",
        diagnostics: [{ severity: "error", message: "interrupted", code: "interrupted" }],
      }),
    );
    expect(model.state).toBe("stopped");
    expect(model.isError).toBe(false);
    expect(model.summary).toBe("Skill load stopped");
    expect(model.announcement).toBeNull();
  });

  it("reads a stopped row and a cancelled outcome as the stopped state", () => {
    expect(skillRowModel(tool({ rowState: "stopped" })).summary).toBe("Skill load stopped");
    expect(skillRowModel(tool({ rowState: "ok", outcome: "cancelled" })).state).toBe("stopped");
  });

  it("refuses a body for an empty recorded output", () => {
    const model = skillRowModel(tool({ rowState: "ok", output: "" }));
    expect(model.output).toBeNull();
    expect(model.expandable).toBe(false);
    expect(model.summary).toBe("editing-cordis-compositions");
  });

  it("falls back to the id when the call recorded no arguments", () => {
    const model = skillRowModel(tool({ rowState: "running", input: "" }));
    expect(model.name).toBe("call-skill-1");
  });

  it("falls back to the raw first line while the arguments are not valid JSON", () => {
    expect(skillRowModel(tool({ rowState: "running", input: '{"name":\n' })).name).toBe('{"name":');
    // A scalar parses as JSON but is not a name object, so the raw line stands.
    expect(skillRowModel(tool({ rowState: "running", input: '"raw-name"' })).name).toBe(
      '"raw-name"',
    );
    // An empty name is not a name, so the raw arguments stand.
    expect(skillRowModel(tool({ rowState: "running", input: '{"name":""}' })).name).toBe(
      '{"name":""}',
    );
    // A malformed name keeps only its first physical line.
    expect(
      skillRowModel(tool({ rowState: "running", input: JSON.stringify({ name: "a\nb" }) })).name,
    ).toBe("a");
  });

  it("keeps an error without any recorded sentence at the name", () => {
    const model = skillRowModel(tool({ rowState: "error" }));
    expect(model.summary).toBe("editing-cordis-compositions");
    expect(model.output).toBeNull();
    expect(model.expandable).toBe(false);
  });
});
