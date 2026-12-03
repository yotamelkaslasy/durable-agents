import { act, render } from "@testing-library/react";
import type { RequestRetryView } from "@durable-agents/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { ChatModelRetryCard } from "./chat-model-retry-card.tsx";

function retry(over: Partial<RequestRetryView> = {}): RequestRetryView {
  return {
    id: "retry:7:2",
    attempt: 2,
    maxAttempts: 4,
    error: "429 Too Many Requests",
    delayMs: 2_000,
    at: 1_760_000_001_000,
    scheduledAt: 1_760_000_000_000,
    state: "scheduled",
    ...over,
  };
}

function card(container: HTMLElement): Element {
  const element = container.querySelector('[data-chat-model-retry="retry:7:2"]');
  if (element === null) throw new Error("the retry card is drawn");
  return element;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ChatModelRetryCard", () => {
  it("draws a waiting retry as a quiet row with its attempt count and recorded delay", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_760_000_000_000);
    const { container } = render(<ChatModelRetryCard retry={retry()} />);

    expect(card(container).getAttribute("data-retry-state")).toBe("scheduled");
    // Attempt N of M, in the reader's words, and the seconds left on the committed deadline.
    expect(container.textContent).toContain("Retrying model request");
    expect(container.textContent).toContain("attempt 2 of 4");
    expect(container.textContent).toContain("1s");
    // The recorded backoff and the failure's own words are behind the disclosure.
    expect(container.textContent).toContain("Retry delay");
    expect(container.textContent).toContain("2000 ms");
    expect(container.textContent).toContain("429 Too Many Requests");
    // Not a bubble and not a control: one disclosure button, no retry action anywhere.
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(1);
    expect(container.textContent).not.toMatch(/try again|retry now/i);
  });

  it("counts the wait down from the committed deadline", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_760_000_000_000);
    const { container } = render(<ChatModelRetryCard retry={retry({ at: 1_760_000_004_000 })} />);
    expect(container.textContent).toContain("4s");

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(container.textContent).toContain("2s");
  });

  it("states a begun retry in the past tense and drops the countdown", () => {
    const { container } = render(
      <ChatModelRetryCard retry={retry({ state: "started", startedAt: 1_760_000_002_000 })} />,
    );
    expect(card(container).getAttribute("data-retry-state")).toBe("started");
    expect(container.textContent).toContain("Retried model request");
    expect(container.textContent).toContain("attempt 2 of 4");
    expect(container.querySelector("[data-retry-countdown]")).toBeNull();
  });

  it("names a cancelled retry, so a stopped wait is never left reading as waiting", () => {
    const { container } = render(<ChatModelRetryCard retry={retry({ state: "cancelled" })} />);
    expect(card(container).getAttribute("data-retry-state")).toBe("cancelled");
    expect(container.textContent).toContain("Model request retry cancelled");
    expect(container.textContent).not.toContain("Retrying model request");
    expect(container.querySelector("[data-retry-countdown]")).toBeNull();
  });
});
