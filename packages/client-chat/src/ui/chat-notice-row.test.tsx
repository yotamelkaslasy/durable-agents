import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { SourcedContextView, SubagentStopReason } from "@durable-agents/contracts";

import { ChatNoticeRow } from "./chat-notice-row.tsx";

const NOTICE_BODY = "Subagent session-1 completed.\nIts closing message:\nAll sources copied.\n";
const RECORDED_AT = new Date(2026, 0, 15, 9, 5, 0).getTime();
const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();

function context(source: string, form = "notice"): SourcedContextView {
  return { source, producer: "host", timestamp: RECORDED_AT, form };
}

function settlement(stopReason?: SubagentStopReason): SourcedContextView {
  return {
    ...context("subagent"),
    sourceFacts: {
      kind: "subagent",
      senderSessionId: "session-1",
      summary: "The child ended its run.",
      ...(stopReason === undefined ? {} : { stopReason }),
    },
  };
}

describe("ChatNoticeRow", () => {
  it.each([
    ["completed", "Subagent run completed"],
    ["aborted", "Subagent run stopped"],
    ["error", "Subagent run failed"],
    ["max-tokens", "Subagent reached the token limit"],
    ["refusal", "Subagent declined the task"],
    [undefined, "Subagent run ended"],
  ] as const)(
    "names the recorded %s reason without interpreting the summary",
    (reason, heading) => {
      render(
        <ChatNoticeRow form="notice" context={settlement(reason)} text={NOTICE_BODY} now={NOW} />,
      );
      expect(
        screen.getByRole("button", { name: `${heading} The child ended its run. 09:05` }),
      ).toBeTruthy();
    },
  );

  it("shares the accordion keyboard path, keeps attributes and discloses unchanged text only", () => {
    const { container } = render(
      <ChatNoticeRow
        form="notice"
        context={settlement("completed")}
        text={NOTICE_BODY}
        now={NOW}
      />,
    );
    const header = screen.getByRole("button", {
      name: "Subagent run completed The child ended its run. 09:05",
    });
    expect(header.getAttribute("tabindex")).toBe("0");
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(header.hasAttribute("data-disclosure-row")).toBe(true);
    expect(header.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText(/Its closing message:/)).toBeNull();
    fireEvent.keyDown(header, { key: "Enter" });
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("p")?.textContent).toBe(NOTICE_BODY);
    expect(container.textContent).not.toContain("This notification triggered this response.");
    expect(container.querySelector("[data-chat-notice]")?.getAttribute("data-chat-notice")).toBe(
      "notice",
    );
    expect(
      container.querySelector("[data-chat-notice-source]")?.getAttribute("data-chat-notice-source"),
    ).toBe("subagent");
    fireEvent.keyDown(header, { key: " " });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("p")).toBeNull();
  });

  it.each([
    ["completed", 0, "shell pnpm build · completed"],
    ["killed", undefined, "shell pnpm build · cancelled"],
    ["failed", 2, "shell pnpm build · failed · exit 2"],
  ] as const)("shows a job's %s account and its own clock", (status, exitCode, account) => {
    render(
      <ChatNoticeRow
        form="notice"
        context={{
          ...context("job"),
          sourceFacts: {
            kind: "job",
            jobId: "job-1",
            jobKind: "shell",
            label: "pnpm build",
            status,
            ...(exitCode === undefined ? {} : { exitCode }),
          },
        }}
        text="done"
        now={NOW}
      />,
    );
    const header = screen.getByRole("button", { name: `Background job ${account} 09:05` });
    expect(header.querySelector("time")?.getAttribute("dateTime")).toBe(
      new Date(RECORDED_AT).toISOString(),
    );
    expect(header.querySelector("[title]")?.getAttribute("title")).toBe("Background job");
    expect(screen.getByTitle(account).textContent).toBe(account);
  });

  it.each([
    ["builder", "from builder"],
    [undefined, "from session session-1"],
  ])("names the relay sender %s or its session fallback", (senderLabel, account) => {
    const { container } = render(
      <ChatNoticeRow
        form="relay"
        context={{
          ...context("agent", "relay"),
          sourceFacts: {
            kind: "agent",
            senderSessionId: "session-1",
            ...(senderLabel === undefined ? {} : { senderLabel }),
          },
        }}
        text="The build is green."
        now={NOW}
      />,
    );
    expect(
      screen.getByRole("button", { name: `Message from another agent ${account} 09:05` }),
    ).toBeTruthy();
    expect(container.querySelector("[data-chat-notice]")?.getAttribute("data-chat-notice")).toBe(
      "relay",
    );
    expect(
      container.querySelector("[data-chat-notice-source]")?.getAttribute("data-chat-notice-source"),
    ).toBe("agent");
  });

  it.each(["custom", "schedule"])("uses a generic heading and no account for %s", (source) => {
    const { container } = render(
      <ChatNoticeRow form="notice" context={context(source)} text="done" now={NOW} />,
    );
    expect(screen.getByRole("button", { name: "Host notice 09:05" })).toBeTruthy();
    expect(container.querySelector("[data-chat-notice-summary]")).toBeNull();
  });

  it.each([
    ["subagent", "Subagent run ended"],
    ["job", "Background job"],
    ["agent", "Message from another agent"],
  ])("uses source vocabulary for an old %s record without facts", (source, heading) => {
    render(<ChatNoticeRow form="notice" context={context(source)} text="done" now={NOW} />);
    expect(screen.getByRole("button", { name: `${heading} 09:05` })).toBeTruthy();
  });

  it.each([
    ["notice", "Execution requested"],
    ["relay", "Task message received"],
  ] as const)("keeps legacy %s copy only when context is absent", (form, heading) => {
    const { container } = render(<ChatNoticeRow form={form} text="done" now={NOW} />);
    const header = screen.getByRole("button", { name: heading });
    expect(header.querySelector("time")).toBeNull();
    expect(container.querySelector("[data-chat-notice-source]")).toBeNull();
  });

  it("bounds the visible Unicode account and its title without changing the body", () => {
    const summary = `  First\n\t${"😀".repeat(170)}  tail`;
    const view = settlement("completed");
    if (view.sourceFacts?.kind !== "subagent") throw new Error("expected settlement facts");
    const { container } = render(
      <ChatNoticeRow
        form="notice"
        context={{ ...view, sourceFacts: { ...view.sourceFacts, summary } }}
        text={summary}
        now={NOW}
      />,
    );
    const account = container.querySelector("[data-chat-notice-summary]");
    const bounded = account?.textContent ?? "";
    expect(Array.from(bounded)).toHaveLength(160);
    expect(bounded).toMatch(/^First 😀/u);
    expect(bounded).not.toMatch(/[\n\t]/u);
    expect(bounded).not.toMatch(/[\uD800-\uDBFF]$/u);
    expect(account?.getAttribute("title")).toBe(bounded);
    fireEvent.click(screen.getByRole("button", { name: /Subagent run completed First/ }));
    expect(container.querySelector("p")?.textContent).toBe(summary);
  });
});
