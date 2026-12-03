import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { askTranscriptModel } from "@durable-agents/client-tools";
import type { ToolRowState } from "@durable-agents/contracts";
import { ChatTranscriptQuestionCard } from "./chat-question-card.tsx";

const input = {
  questions: [
    {
      id: "release",
      question: "How should we ship?",
      header: "Release",
      detail: "Keep **the tests** before release.",
      multi_select: true,
      options: [
        { label: "Now", description: "Publish immediately" },
        { label: "Later", description: "Wait for checks" },
      ],
    },
  ],
};

function card(output: unknown, rowState: ToolRowState = "ok", failureMessage?: string) {
  const model = askTranscriptModel(input, output);
  if (model === null) throw new Error("Question fixture must decode");
  return render(
    <ChatTranscriptQuestionCard
      model={model}
      rowState={rowState}
      {...(failureMessage === undefined ? {} : { failureMessage })}
    />,
  );
}

describe("ChatTranscriptQuestionCard", () => {
  it("retains question details, all choices/descriptions, selected and custom answers", () => {
    card({
      answers: [
        { id: "release", selected: ["Later"], custom: "After the focused tests.\nThen release." },
      ],
    });
    expect(screen.getByRole("region", { name: "How should we ship?" })).toBeDefined();
    expect(screen.getByText("Release")).toBeDefined();
    expect(screen.getByText("the tests").tagName).toBe("STRONG");
    expect(screen.getByRole("list", { name: "Choices · select multiple" })).toBeDefined();
    expect(screen.getByText("Publish immediately")).toBeDefined();
    expect(screen.getByText("Wait for checks")).toBeDefined();
    expect(screen.getByText("Selected").parentElement?.textContent).toContain("Later");
    expect(screen.getByText(/After the focused tests/)).toBeDefined();
    expect(screen.getByText("Answered")).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("records skip without inventing a selection", () => {
    card({ answers: [{ id: "release", selected: [] }] }, "error");
    expect(screen.getByText("Skipped")).toBeDefined();
    expect(screen.queryByText("Selected")).toBeNull();
    expect(screen.queryByText("Failed · not answered")).toBeNull();
  });

  it.each([
    ["preparing", "Awaiting answer"],
    ["running", "Awaiting answer"],
    ["stopped", "Stopped · not answered"],
    ["error", "Failed · not answered"],
    ["ok", "Answer not recorded"],
  ] as const)("distinguishes %s from an answer or skip", (state, label) => {
    card(undefined, state);
    expect(screen.getByText(label)).toBeDefined();
    expect(screen.queryByText("Answered")).toBeNull();
    expect(screen.queryByText("Skipped")).toBeNull();
  });

  it("keeps the committed failure next to the complete question", () => {
    card({ error: "Question interrupted" }, "error");
    expect(screen.getByText("Question interrupted")).toBeDefined();
    expect(screen.getByText("How should we ship?")).toBeDefined();
    expect(screen.getByText("Publish immediately")).toBeDefined();
  });

  it("shows a partially answered batch without calling the later question skipped", () => {
    const model = askTranscriptModel(
      { questions: [...input.questions, { id: "next", question: "What next?" }] },
      { answers: [{ id: "release", selected: ["Now"] }] },
    );
    if (model === null) throw new Error("Question fixture must decode");
    render(<ChatTranscriptQuestionCard model={model} rowState="stopped" />);
    expect(screen.getByText("Answered")).toBeDefined();
    expect(screen.getByText("Stopped · not answered")).toBeDefined();
    expect(screen.getByText("2 of 2")).toBeDefined();
  });
});
