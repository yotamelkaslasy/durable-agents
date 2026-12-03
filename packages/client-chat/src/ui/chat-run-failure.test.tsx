import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RUN_FAILURE_REASONS, type RunFailureReason } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatRunFailure } from "./chat-run-failure.tsx";

/**
 * The lead-in the reader sees for each harness reason. The reason word after the dash is
 * pi-durable's own vocabulary and travels unchanged; the sentence before it is the local
 * copy, so a stopped run never reads as a model failure.
 */
const LEAD_IN: Record<RunFailureReason, string> = {
  model_error: "Run failed",
  no_model: "Run failed",
  aborted: "Run stopped",
  reset: "Run ended",
  faulted: "Run failed",
  orphaned: "Run failed",
  interrupted: "Run stopped",
  restart_limit: "Run stopped",
  nothing_to_answer: "Run ended",
  turn_limit: "Run ended",
};

describe("ChatRunFailure", () => {
  it("states the debugged session's stopped run in the harness's own words", () => {
    const { container } = render(<ChatRunFailure failure={{ reason: "aborted" }} />);

    // The debugged session's record was { taskId, inputs, reason: "aborted", first }: a
    // stop records no detail, so the row is the reason alone — and it names "aborted"
    // rather than reading the run as an ordinary answer.
    expect(screen.getByRole("status").textContent).toBe("Run stopped — aborted");
    expect(container.querySelector("[data-run-failure]")?.getAttribute("data-run-failure")).toBe(
      "aborted",
    );
  });

  it("carries the failure's own words verbatim under the reason", () => {
    const { container } = render(
      <ChatRunFailure failure={{ reason: "model_error", detail: "provider said 500" }} />,
    );

    // Two lines: the reason, then the recorded words with no fold or paraphrase.
    expect([...container.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
      "Run failed — model_error",
      "provider said 500",
    ]);
  });

  it("leads every harness reason with its own sentence", () => {
    for (const reason of RUN_FAILURE_REASONS) {
      const { unmount } = render(<ChatRunFailure failure={{ reason }} />);
      expect(screen.getByRole("status").textContent).toBe(`${LEAD_IN[reason]} — ${reason}`);
      unmount();
    }
  });

  it("resumes a capped run through the one control and reports its flight", async () => {
    let release: (() => void) | undefined;
    const onContinue = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(
      <ChatRunFailure
        failure={{ reason: "turn_limit", detail: "40 turns" }}
        onContinue={onContinue}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    // The harness admits one continue per idle conversation: the control owns the span
    // instead of letting a second click race the first into a refusal.
    const inFlight = screen.getByRole("button", { name: "Continuing…" });
    expect((inFlight as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(inFlight);
    expect(onContinue).toHaveBeenCalledTimes(1);

    release?.();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy());
  });

  it("offers no control for an end a continue could not change", () => {
    render(
      <ChatRunFailure failure={{ reason: "nothing_to_answer" }} onContinue={async () => {}} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});
