import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { QuestionView } from "@durable-agents/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { EMPTY_QUESTION_DRAFT, type QuestionDraft } from "../question-drafts-store.ts";
import { ChatQuestionCard } from "./chat-question-card.tsx";

const single: QuestionView = {
  id: "qst-1",
  prompt: "Which surface should take the composer seat?",
  options: [
    { id: "opt-1", label: "Plan review", description: "The pending plan's summary." },
    { id: "opt-2", label: "Approval" },
  ],
  multiple: false,
  ownAnswer: false,
  index: 1,
  total: 2,
};

const multiple: QuestionView = {
  ...single,
  id: "qst-2",
  multiple: true,
};

const ownAnswer: QuestionView = {
  ...single,
  id: "qst-3",
  ownAnswer: true,
};

const detailed: QuestionView = {
  ...single,
  id: "qst-4",
  detail: "The composer seat takes the pending plan's summary.",
};

type AnswerHandler = (
  id: string,
  optionIds: readonly string[],
  answer?: string,
) => void | Promise<void>;

type RenderOptions = {
  /** The controlled draft the panel would hold; the card never keeps it itself. */
  initialDraft?: QuestionDraft;
  onAnswerQuestion?: AnswerHandler;
  /** Observe the edits the card reports, on top of the harness's own draft state. */
  onDraftChange?: (draft: QuestionDraft) => void;
  disabled?: boolean;
};

/**
 * The panel's half of the contract: hold the draft, pass it back down, apply every edit.
 * The card itself only keeps feedback/busy, so every answer assertion goes through this.
 */
function renderCard(question: QuestionView, options: RenderOptions = {}) {
  function ControlledCard() {
    const [draft, setDraft] = useState<QuestionDraft>(options.initialDraft ?? EMPTY_QUESTION_DRAFT);
    return (
      <ChatQuestionCard
        question={question}
        draft={draft}
        onDraftChange={(next) => {
          options.onDraftChange?.(next);
          setDraft(next);
        }}
        {...(options.onAnswerQuestion === undefined
          ? {}
          : { onAnswerQuestion: options.onAnswerQuestion })}
        {...(options.disabled === undefined ? {} : { disabled: options.disabled })}
      />
    );
  }
  return render(<ControlledCard />);
}

/** One option control by its label text; the description rides the label's accessible name. */
function option(name: RegExp): HTMLInputElement {
  return screen.getByRole("radio", { name }) as HTMLInputElement;
}

function checkbox(name: RegExp): HTMLInputElement {
  return screen.getByRole("checkbox", { name }) as HTMLInputElement;
}

/** Flush the card's settle microtask so the next interaction starts from rest. */
async function settle(): Promise<void> {
  await act(async () => {});
}

describe("ChatQuestionCard", () => {
  it("draws one question with its position in the call and radio options", () => {
    const { container } = renderCard(single, { onAnswerQuestion: vi.fn() });

    expect(screen.getByText("Question")).toBeTruthy();
    expect(container.querySelector("[data-question-page]")?.textContent).toBe("1 of 2");
    expect(screen.getByText(single.prompt)).toBeTruthy();
    expect(option(/Plan review/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    // No previous/next pager: the host interrupts one question at a time.
    expect(screen.queryByRole("button", { name: "Previous" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    // No own-answer field when the host did not record that the question allows one.
    expect(screen.queryByLabelText("Your own answer (optional)")).toBeNull();
  });

  it("renders the question's supporting detail between the text and the options", () => {
    const { container } = renderCard(detailed, { onAnswerQuestion: vi.fn() });

    const detail = container.querySelector("[data-question-detail]");
    expect(detail?.textContent).toBe("The composer seat takes the pending plan's summary.");
    // Supporting text, not an option label: the choices keep their own accessible names.
    expect(option(/Plan review/)).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /composer seat takes/ })).toBeNull();
    // It sits above the options, under the question text.
    const firstOption = container.querySelector("input[type='radio']");
    if (detail === null || firstOption === null) throw new Error("expected the detail and options");
    expect(detail.compareDocumentPosition(firstOption) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("renders no detail element for a question without one", () => {
    const { container } = renderCard(single);
    expect(container.querySelector("[data-question-detail]")).toBeNull();
  });

  it("renders the model header as the card eyebrow", () => {
    const { container } = renderCard({ ...single, header: "Confirm" });
    expect(container.querySelector("[data-question-header]")?.textContent).toBe("Confirm");
    expect(screen.getByText("Question")).toBeTruthy();
  });

  it("accepts a free-text answer when the question offers no options", () => {
    const onAnswerQuestion = vi.fn();
    const open: QuestionView = { ...ownAnswer, options: [] };
    renderCard(open, { onAnswerQuestion });

    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByLabelText("Your answer")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "ship it" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-3", [], "ship it");
  });

  it("renders the draft its owner holds, and reports every edit as a whole draft", () => {
    const onDraftChange = vi.fn();
    renderCard(single, { onDraftChange });

    expect(option(/Plan review/).checked).toBe(false);
    fireEvent.click(option(/Plan review/));

    expect(onDraftChange).toHaveBeenCalledWith({ selected: ["opt-1"], own: "" });
    expect(option(/Plan review/).checked).toBe(true);
  });

  it("answers with the host option ids and no words for a complete single choice", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(single, { onAnswerQuestion });

    fireEvent.click(option(/Plan review/));
    // The shortcut hint appears only once the answer is complete.
    expect(screen.getByText(/answers/).textContent).toContain("skips");
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", ["opt-1"], undefined);
  });

  it("collects several host option ids for a multiple question", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(multiple, { onAnswerQuestion });

    fireEvent.click(checkbox(/Plan review/));
    fireEvent.click(checkbox(/Approval/));
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-2", ["opt-1", "opt-2"], undefined);
  });

  it("accepts the reader's own answer alone", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(ownAnswer, { onAnswerQuestion });

    fireEvent.change(screen.getByLabelText("Your own answer (optional)"), {
      target: { value: "  something else  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-3", [], "something else");
  });

  it("sends the reader's own answer beside the chosen option ids", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(ownAnswer, { onAnswerQuestion });

    fireEvent.click(option(/Approval/));
    fireEvent.change(screen.getByLabelText("Your own answer (optional)"), {
      target: { value: "and one more" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-3", ["opt-2"], "and one more");
  });

  it("answers from a restored draft the panel already holds", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(ownAnswer, {
      onAnswerQuestion,
      initialDraft: { selected: ["opt-2"], own: "restored words" },
    });

    expect(option(/Approval/).checked).toBe(true);
    expect((screen.getByLabelText("Your own answer (optional)") as HTMLTextAreaElement).value).toBe(
      "restored words",
    );

    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-3", ["opt-2"], "restored words");
  });

  it("states the reference's validation sentence and answers nothing when incomplete", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(single, { onAnswerQuestion });

    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect(screen.getByRole("status").textContent).toBe("Answer every question before submitting.");
    expect(onAnswerQuestion).not.toHaveBeenCalled();
    // The hint stays away while the answer cannot shortcut through.
    expect(screen.queryByText(/answers ·/)).toBeNull();
  });

  it("skips through the same command with nothing chosen", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(single, { onAnswerQuestion });

    fireEvent.click(screen.getByRole("button", { name: "Skip" }));

    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", [], undefined);
  });

  it("answers on Enter and skips on Escape once the card is complete", async () => {
    const onAnswerQuestion = vi.fn();
    const { container } = renderCard(single, { onAnswerQuestion });
    const card = container.querySelector("[data-chat-question-card]") as HTMLElement;

    fireEvent.click(option(/Approval/));
    fireEvent.keyDown(card, { key: "Enter" });
    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", ["opt-2"], undefined);

    await settle();
    fireEvent.keyDown(card, { key: "Escape" });
    expect(onAnswerQuestion).toHaveBeenCalledWith("qst-1", [], undefined);
  });

  it("keeps Enter for the own-answer field and blocks an incomplete shortcut", () => {
    const onAnswerQuestion = vi.fn();
    renderCard(ownAnswer, { onAnswerQuestion });
    const card = document.querySelector("[data-chat-question-card]") as HTMLElement;

    fireEvent.keyDown(card, { key: "Enter" });
    expect(onAnswerQuestion).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByLabelText("Your own answer (optional)"), { key: "Enter" });
    expect(onAnswerQuestion).not.toHaveBeenCalled();
  });

  it("locks the whole card while an answer is in flight", async () => {
    let settleAnswer: () => void = () => {};
    const onAnswerQuestion = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settleAnswer = resolve;
        }),
    );
    renderCard(single, { onAnswerQuestion });

    fireEvent.click(option(/Approval/));
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));

    expect((screen.getByRole("button", { name: "Answer" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Skip" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      settleAnswer();
    });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Answer" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  it("keeps the actions disabled when the caller holds no handler", () => {
    renderCard(single);

    expect((screen.getByRole("button", { name: "Answer" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Skip" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
