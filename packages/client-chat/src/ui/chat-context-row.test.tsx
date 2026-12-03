import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import type { SourcedContextView } from "@durable-agents/contracts";

import { ChatContextRow } from "./chat-context-row.tsx";

/** A fixed same-day pair, so the clock's cut is deterministic in every local calendar. */
const RECORDED_AT = new Date(2026, 0, 15, 9, 5, 0).getTime();
const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime();

/** The base facts every sourced context entry carries, before its optional provenance. */
function context(source: string, form?: string): SourcedContextView {
  return {
    source,
    producer: "host",
    timestamp: RECORDED_AT,
    ...(form === undefined ? {} : { form }),
  };
}

/**
 * The quiet sourced context row: every `da.context`/`da.skill-invocation` entry becomes a
 * collapsed disclosure (upstream's `ContextInjectionRow.tsx`) so instructions, the runtime
 * snapshot, a recall, a time reading and a user-invoked skill are inspectable without
 * leaving Chat. The suite pins the reference's `Context injection · <source>` header, the
 * opaque fallback, the record's own clock, the collapsed-then-disclosed body, the one-line
 * provenance account, and the provenance detail ahead of model text.
 */
describe("ChatContextRow", () => {
  it("separates the context role from each recorded source's reader-facing word", () => {
    const cases: { readonly view: SourcedContextView; readonly name: RegExp }[] = [
      { view: context("agent-instructions", "instructions"), name: /agent instructions/i },
      { view: context("runtime-context", "snapshot"), name: /runtime context/i },
      { view: context("session-reference"), name: /recalled sessions/i },
      {
        view: { ...context("skill-catalog", "catalog"), skills: ["agent-notes", "react-router"] },
        name: /skill catalog/i,
      },
      { view: context("time"), name: /time reading/i },
    ];

    for (const { view, name } of cases) {
      const { unmount } = render(
        <ChatContextRow context={view} text="the model-facing body" now={NOW} />,
      );
      const header = screen.getByRole("button", { name });
      expect(header.textContent).toContain("Context injection");
      expect(header.getAttribute("aria-expanded")).toBe("false");
      unmount();
    }
  });

  it("names a user-invoked skill's role and the skill beside it", () => {
    render(
      <ChatContextRow
        context={context("skill")}
        skillName="code-review"
        text="the injected body"
        now={NOW}
      />,
    );

    expect(screen.getByRole("button", { name: /skill invocation.*code-review/i })).toBeTruthy();
  });

  it("prints the record's own local clock beside the title", () => {
    const { container } = render(
      <ChatContextRow context={context("time")} text="a reading" now={NOW} />,
    );

    const header = screen.getByRole("button", { name: /time reading/i });
    const time = header.querySelector("time");
    expect(time?.textContent).toBe("09:05");
    expect(time?.getAttribute("dateTime")).toBe(new Date(RECORDED_AT).toISOString());
    const row = container.querySelector("[data-chat-context]");
    expect(row?.getAttribute("data-chat-context-source")).toBe("time");
    expect(row?.hasAttribute("data-chat-context-form")).toBe(false);
  });

  it("keeps the model-facing body until the reader asks", () => {
    const { container } = render(
      <ChatContextRow
        context={context("runtime-context", "snapshot")}
        text="the model-facing snapshot"
        now={NOW}
      />,
    );

    const header = screen.getByRole("button", { name: /runtime context/i });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain("the model-facing snapshot");

    fireEvent.click(header);

    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("the model-facing snapshot");
    const row = container.querySelector("[data-chat-context]");
    expect(row?.getAttribute("data-chat-context-form")).toBe("snapshot");
  });

  it("leads the body with the writer's provenance detail, then the model-facing text", () => {
    const instructions: SourcedContextView = {
      ...context("agent-instructions", "instructions"),
      baseline: true,
      changes: [{ action: "set", path: "AGENTS.md" }],
    };
    const { container } = render(
      <ChatContextRow
        context={instructions}
        text="<system-reminder>guidance</system-reminder>"
        now={NOW}
      />,
    );

    const header = screen.getByRole("button", { name: /agent instructions/i });
    // The reference's one-line account rides the collapsed row, so the reader can
    // tell which files an instruction change touched without opening it.
    expect(header.textContent).toContain("Agent instructions baseline · 1 file");
    fireEvent.click(header);

    const detail = container.querySelector("[data-chat-context-provenance]");
    expect(detail?.textContent).toContain("Agent instructions baseline · 1 file");
    expect(detail?.textContent).toContain("loaded AGENTS.md");
    const body = container.textContent ?? "";
    expect(body.indexOf("loaded AGENTS.md")).toBeLessThan(
      body.indexOf("<system-reminder>guidance</system-reminder>"),
    );
  });

  it("shows the copied recall provenance and retained/omitted counts", () => {
    const { container } = render(
      <ChatContextRow
        context={{
          ...context("session-reference"),
          references: [
            {
              sessionId: "session-1",
              label: "Prior analysis",
              stats: {
                originalMessages: 6,
                retainedMessages: 4,
                omittedMessages: 2,
                omittedBytes: 120,
                compacted: true,
                truncated: true,
              },
            },
          ],
        }}
        text="recorded recall body"
        now={NOW}
      />,
    );
    const header = screen.getByRole("button", {
      name: /Context injection Recalled sessions Recalled 1 session · Prior analysis 09:05/,
    });
    fireEvent.click(header);
    const detail = container.querySelector("[data-chat-context-provenance]")?.textContent;
    expect(detail).toContain("Prior analysis (session-1)");
    expect(detail).toContain("4 retained, 2 omitted messages, 120 omitted bytes, compacted");
    expect(screen.getByText("recorded recall body")).toBeTruthy();
  });

  it("shows the copied skill catalog's provenance and full names", () => {
    const { container } = render(
      <ChatContextRow
        context={{
          ...context("skill-catalog", "catalog"),
          skills: ["react-conventions", "react-router"],
        }}
        text="recorded catalog body"
        now={NOW}
      />,
    );
    const header = screen.getByRole("button", {
      name: /Context injection Skill catalog Skill catalog · 2 skills · react-conventions, react-router 09:05/,
    });
    fireEvent.click(header);
    expect(container.querySelector("[data-chat-context-provenance]")?.textContent).toContain(
      "· react-router",
    );
    expect(screen.getByText("recorded catalog body")).toBeTruthy();
  });

  it("does not render an empty provenance detail for a notice account", () => {
    const { container } = render(
      <ChatContextRow context={context("job", "notice")} text="recorded notice body" now={NOW} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Context injection job Background job 09:05/ }),
    );
    expect(container.querySelector("[data-chat-context-provenance]")).toBeNull();
    expect(screen.getByText("recorded notice body")).toBeTruthy();
  });

  it("draws the loop check quietly, with no form attribute and no summary", () => {
    const text =
      "You are repeating the exact same tool call with identical arguments. Carefully analyze";
    const { container } = render(
      <ChatContextRow context={context("loop-hygiene")} text={text} now={NOW} />,
    );

    const rows = container.querySelectorAll("[data-chat-context]");
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row?.getAttribute("data-chat-context-source")).toBe("loop-hygiene");
    expect(row?.hasAttribute("data-chat-context-form")).toBe(false);
    expect(row?.querySelector("[data-chat-context-summary]")).toBeNull();

    const header = screen.getByRole("button", { name: /context injection.*loop check/i });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(header);
    expect(container.textContent).toContain(text);
  });

  it("keeps an unnameable source attributable and falls back to the model text", () => {
    const { container } = render(
      <ChatContextRow context={context("custom-context")} text="the recorded body" now={NOW} />,
    );

    // Upstream's opaque fallback names the recorded source rather than dropping the row.
    const header = screen.getByRole("button", { name: /context injection.*custom-context/i });
    fireEvent.click(header);

    expect(container.querySelector("[data-chat-context-provenance]")).toBeNull();
    expect(container.textContent).toContain("the recorded body");
  });

  it("renders a record with no context at all, without inventing a clock or a source", () => {
    const { container } = render(<ChatContextRow text="the recorded body" now={NOW} />);

    const header = screen.getByRole("button", { name: "Context injection" });
    expect(header.querySelector("time")).toBeNull();
    expect(container.querySelector("[data-chat-context-source]")).toBeNull();
    expect(container.querySelector("[data-chat-context-form]")).toBeNull();

    fireEvent.click(header);
    expect(container.textContent).toContain("the recorded body");
  });
});
