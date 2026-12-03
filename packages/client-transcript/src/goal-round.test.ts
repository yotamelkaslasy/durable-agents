import { describe, expect, it } from "vite-plus/test";
import { parseGoalRoundPrompt } from "./goal-round.js";

const INSTRUCTION =
  "Continue working toward the objective in this same session. Treat the current " +
  "workspace, tool results, and durable session state as authoritative; inspect them " +
  "instead of assuming earlier narration is still current. Make concrete progress and " +
  "verify the result.";

function roundText(input: {
  readonly objective: string;
  readonly round: number;
  readonly maxRounds: number;
  readonly instruction?: string;
  readonly gate?: string;
  readonly extraAfterClose?: string;
}): string {
  return [
    "<goal_round>",
    `Objective: ${JSON.stringify(input.objective)}`,
    `Round: ${input.round}/${input.maxRounds}`,
    "",
    input.instruction ?? INSTRUCTION,
    ...(input.gate === undefined ? [] : ["", input.gate]),
    "</goal_round>",
    ...(input.extraAfterClose === undefined ? [] : [input.extraAfterClose]),
  ].join("\n");
}

const GATE = [
  "<gate_failure>",
  "The goal's quality gate did not pass. The judge was skipped; this is your next instruction.",
  'Command: "pnpm test"',
  "Failure: exit-code",
  "Exit code: 1",
  "<gate_output>",
  "1 failed",
  "  expected 2 to be 1",
  "</gate_output>",
  "Fix the underlying problem so this gate passes, then re-run it to confirm. Do not mark the goal complete while the gate fails.",
  "</gate_failure>",
].join("\n");

describe("parseGoalRoundPrompt", () => {
  it("reads the objective, round budget and continuation instruction", () => {
    const objective =
      "Run the user-selected interactive EGM working review for docs/designs/2026-11-22-session-tree-rail.md in a new cycle.";
    expect(parseGoalRoundPrompt(roundText({ objective, round: 1, maxRounds: 256 }))).toEqual({
      objective,
      round: 1,
      maxRounds: 256,
      instruction: INSTRUCTION,
    });
  });

  it("decodes an objective with quotes and newlines from its JSON string", () => {
    const objective = 'Ship "the" thing\nthen verify it\tcarefully';
    expect(parseGoalRoundPrompt(roundText({ objective, round: 7, maxRounds: 8 }))).toEqual({
      objective,
      round: 7,
      maxRounds: 8,
      instruction: INSTRUCTION,
    });
  });

  it("reads a failed gate with its command, code, exit code and output", () => {
    expect(
      parseGoalRoundPrompt(
        roundText({ objective: "Fix the suite", round: 2, maxRounds: 8, gate: GATE }),
      ),
    ).toEqual({
      objective: "Fix the suite",
      round: 2,
      maxRounds: 8,
      instruction: INSTRUCTION,
      gateFailure: {
        command: "pnpm test",
        code: "exit-code",
        exitCode: 1,
        output: "1 failed\n  expected 2 to be 1",
      },
    });
  });

  it("reads a gate with no observed exit code", () => {
    const gate = GATE.split("\n")
      .filter((line) => line !== "Exit code: 1")
      .join("\n")
      .replace("Failure: exit-code", "Failure: runner-failed");
    expect(
      parseGoalRoundPrompt(roundText({ objective: "Fix the suite", round: 2, maxRounds: 8, gate }))
        ?.gateFailure,
    ).toEqual({
      command: "pnpm test",
      code: "runner-failed",
      output: "1 failed\n  expected 2 to be 1",
    });
  });

  it("leaves every message that is not exactly a round as an ordinary prompt", () => {
    const plain = roundText({ objective: "Do it", round: 1, maxRounds: 8 });
    for (const text of [
      "",
      "hello",
      '<goal_round>\nObjective: "x"\n</goal_round>',
      '<goal_round>\nObjective: "x"\nRound: 1/8\n</goal_round>',
      plain.replace('Objective: "Do it"', "Objective: not-json"),
      plain.replace('Objective: "Do it"', "Objective: 42"),
      roundText({ objective: "Do it", round: 2, maxRounds: 1 }),
      roundText({ objective: "Do it", round: 0, maxRounds: 8 }),
      roundText({ objective: "Do it", round: 1, maxRounds: 8, instruction: "" }),
      plain.replace("\n\n", "\n"),
      roundText({
        objective: "Do it",
        round: 1,
        maxRounds: 8,
        gate: GATE.replace("</gate_output>", ""),
      }),
      roundText({
        objective: "Do it",
        round: 1,
        maxRounds: 8,
        gate: GATE.replace("Failure: exit-code", "Unknown: x"),
      }),
      roundText({
        objective: "Do it",
        round: 1,
        maxRounds: 8,
        extraAfterClose: "echo",
      }),
    ]) {
      expect(parseGoalRoundPrompt(text), text).toBeNull();
    }
  });
});
