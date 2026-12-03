import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import type { GroupSummary, ProcessGroup } from "@durable-agents/client-transcript";
import type { TranscriptItem } from "@durable-agents/client-transcript";
import { presentationPolicyFor } from "@durable-agents/client-transcript";
import { useTranscriptDisclosureStore } from "@durable-agents/client-store";
import { ChatAccordion } from "./chat-accordion.tsx";
import { ChatProcessGroup } from "./chat-process-group.tsx";

const sheet = readFileSync(join(import.meta.dirname, "chat-process-group.module.css"), "utf8");

function member(key: string): TranscriptItem {
  return {
    kind: "tool",
    key,
    entryId: "a1",
    entryIndex: 0,
    turn: 1,
    slot: { source: "tool", toolId: key, index: 0 },
    process: true,
  };
}

const group: ProcessGroup = {
  key: "process:1:u1:user",
  turn: 1,
  members: [member("a1:tool:t1"), member("a1:tool:t2")],
};

const summary: GroupSummary = {
  key: group.key,
  activity: {
    calls: 2,
    failed: 0,
    counts: [{ category: "read", count: 2 }],
    live: null,
    running: false,
  },
  steps: 2,
};

const runningSummary: GroupSummary = {
  key: group.key,
  activity: {
    calls: 1,
    failed: 0,
    counts: [{ category: "commands", count: 1 }],
    live: { category: "commands", detail: "pnpm test" },
    running: true,
  },
  steps: 1,
};

function renderGroup(
  mode: Parameters<typeof presentationPolicyFor>[0],
  running = false,
  groupSummary: GroupSummary = summary,
) {
  return render(
    <ChatProcessGroup
      group={group}
      summary={groupSummary}
      policy={presentationPolicyFor(mode)}
      running={running}
    >
      <p>member row</p>
    </ChatProcessGroup>,
  );
}

describe("ChatProcessGroup", () => {
  beforeEach(() => {
    useTranscriptDisclosureStore.getState().clear();
  });

  it("marks the section with the group key and its turn", () => {
    const { container } = renderGroup("standard");

    expect(container.querySelector("[data-chat-process-group='process:1:u1:user']")).toBeTruthy();
    expect(container.querySelector("[data-turn='1']")).toBeTruthy();
  });

  it("draws the header under collapsed and prints the activity meta", () => {
    renderGroup("compact");

    expect(screen.getByRole("button")).toBeTruthy();
    expect(screen.getByText("Reads")).toBeTruthy();
    expect(screen.getByText("2 calls")).toBeTruthy();
  });

  it("draws one header line and no stacked previews in any mode", () => {
    for (const mode of ["compact", "standard", "detailed"] as const) {
      const view = renderGroup(mode);
      const trigger = view.getByRole("button");

      expect(view.container.querySelector("[data-chat-group-previews]")).toBeNull();
      // The accordion's content lane holds the shimmer root alone: no second row.
      expect(trigger.children[1]?.children).toHaveLength(1);
      expect(trigger.textContent).toBe("Reads2 calls");
      view.unmount();
    }
  });

  it("carries the live detail only when the policy asks for it", () => {
    const compact = renderGroup("compact", true, runningSummary);
    const compactRow = compact.getByRole("button");
    expect(compactRow.textContent).toContain("Running");
    expect(compactRow.textContent).not.toContain("pnpm test");
    compact.unmount();

    const standard = renderGroup("standard", true, runningSummary);
    expect(standard.getByRole("button").textContent).toContain("Running pnpm test");
  });

  it("states a call-less group's step count beside Reasoning", () => {
    renderGroup("standard", false, {
      ...summary,
      activity: { calls: 0, failed: 0, counts: [], live: null, running: false },
      steps: 3,
    });

    expect(screen.getByText("Reasoning")).toBeTruthy();
    expect(screen.getByText("3 steps")).toBeTruthy();
  });

  it("shimmers the header only while the group runs", () => {
    const settled = renderGroup("standard");
    expect(settled.container.querySelector("[data-shimmer]")).toBeNull();
    settled.unmount();

    const running = renderGroup("standard", true, runningSummary);
    const shimmer = running.container.querySelector("[data-shimmer]");
    expect(shimmer?.textContent).toContain("Running pnpm test");
    expect(shimmer?.textContent).toContain("1 call");
    expect(
      running.container.querySelector("[data-shimmer-decoration]")?.getAttribute("aria-hidden"),
    ).toBe("true");
    const decoration = shimmer?.querySelector(':scope > [aria-hidden="true"]');
    expect(decoration?.hasAttribute("inert")).toBe(true);
    // The decorative copy is inert and aria-hidden; only the real title is readable.
    const readable = running
      .getAllByText("Running pnpm test")
      .filter((node) => node.closest('[aria-hidden="true"]') === null);
    expect(readable).toHaveLength(1);
  });

  it("draws the header for a historical turn under detailed", () => {
    renderGroup("detailed");
    expect(screen.getByRole("button")).toBeTruthy();
  });

  it("draws no header under detailed while its turn runs", () => {
    renderGroup("detailed", true);

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("member row")).toBeTruthy();
  });

  it("draws no header and no cap under verbose", () => {
    const { container } = renderGroup("verbose");

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.querySelector("[data-chat-group-body]")).toBeTruthy();
  });

  it("keeps a group's body closed while the enclosing Turn fold is closed", () => {
    const persistKey = "conversation:group:fold";
    useTranscriptDisclosureStore.getState().setRowOpen(persistKey, true);
    const fold = (open: boolean) => (
      <ChatAccordion findable open={open} trigger={<span>fold</span>}>
        <ChatProcessGroup
          group={group}
          summary={summary}
          policy={presentationPolicyFor("standard")}
          persistKey={persistKey}
        >
          <p>member row</p>
        </ChatProcessGroup>
      </ChatAccordion>
    );
    const view = render(fold(false));
    const section = view.container.querySelector("[data-chat-process-group]") as HTMLElement;
    const trigger = section.querySelector("[data-disclosure-row]") as HTMLElement;
    const body = section.querySelector("[data-body-indent]") as HTMLElement;

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(body.getAttribute("hidden")).toBe("until-found");
    // The reader's open choice is preserved for the next open of the fold.
    expect(useTranscriptDisclosureStore.getState().openByKey[persistKey]).toBe(true);

    view.rerender(fold(true));
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(body.hasAttribute("hidden")).toBe(false);
  });

  it("falls back to Process and the step count when no summary arrived", () => {
    render(
      <ChatProcessGroup
        group={group}
        summary={undefined}
        policy={presentationPolicyFor("standard")}
      >
        <p>member row</p>
      </ChatProcessGroup>,
    );

    expect(screen.getByText("Process")).toBeTruthy();
    expect(screen.getByText("2 steps")).toBeTruthy();
  });

  it("keeps its closed body findable and its capped scrollport on the token sheet", () => {
    const { container } = renderGroup("standard");

    expect(container.querySelector('[hidden="until-found"]')).toBeTruthy();
    expect(sheet).toMatch(/max-height:\s*min\(400px,\s*50vh\)/);
    expect(sheet).toMatch(/\.body\[hidden="until-found"\]\s*\{[^}]*padding:\s*0/);
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });

  /**
   * With a key, the group's open state is the store's and nothing else. The old shape kept a
   * second `useState` beside the store read, so a restored-open group drew `aria-expanded="true"`
   * over a scrollport that had never been told it was open.
   */
  it("draws a restored-open group from the store, header and body agreeing", () => {
    useTranscriptDisclosureStore.getState().setRowOpen("group:1", true);

    const { container } = render(
      <ChatProcessGroup
        group={group}
        summary={summary}
        policy={presentationPolicyFor("standard")}
        persistKey="group:1"
      >
        <p>member row</p>
      </ChatProcessGroup>,
    );
    const row = container.querySelector("[data-disclosure-row]");
    const body = container.querySelector("[data-body-indent]");

    expect(row?.getAttribute("aria-expanded")).toBe("true");
    // A restored-open body is not hidden and is mounted: the header and the body are one state.
    expect(body).toBeTruthy();
    expect(body?.hasAttribute("hidden")).toBe(false);
    expect(screen.getByText("member row").closest("[hidden]")).toBeNull();
  });

  it("closes through the one owner, so the store keeps the reader's choice", () => {
    useTranscriptDisclosureStore.getState().setRowOpen("group:1", true);
    const { container, unmount } = render(
      <ChatProcessGroup
        group={group}
        summary={summary}
        policy={presentationPolicyFor("standard")}
        persistKey="group:1"
      >
        <p>member row</p>
      </ChatProcessGroup>,
    );
    fireEvent.click(container.querySelector("[data-disclosure-row]")!);

    expect(useTranscriptDisclosureStore.getState().openByKey["group:1"]).toBe(false);
    unmount();

    const second = render(
      <ChatProcessGroup
        group={group}
        summary={summary}
        policy={presentationPolicyFor("standard")}
        persistKey="group:1"
      >
        <p>member row</p>
      </ChatProcessGroup>,
    );
    expect(
      second.container.querySelector("[data-disclosure-row]")?.getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("leaves an unkeyed group's open state in the component", () => {
    const { container } = renderGroup("standard");
    const row = (): Element | null => container.querySelector("[data-disclosure-row]");

    fireEvent.click(row()!);

    expect(row()?.getAttribute("aria-expanded")).toBe("true");
    expect(Object.keys(useTranscriptDisclosureStore.getState().openByKey)).toHaveLength(0);
  });

  it("re-seeds a group whose key changes under an already-mounted body", () => {
    // A conversation switch keeps the pane mounted while the key changes. Both keys are
    // open here, so `expanded` never flips and only the key can tell the group the body it
    // holds is a different conversation's.
    useTranscriptDisclosureStore.getState().setRowOpen("group:a", true);
    useTranscriptDisclosureStore.getState().setRowOpen("group:b", true);
    const view = (key: string) => (
      <ChatProcessGroup
        group={group}
        summary={summary}
        policy={presentationPolicyFor("standard")}
        persistKey={key}
      >
        <p>member row</p>
      </ChatProcessGroup>
    );
    const { container, rerender } = render(view("group:a"));
    const body = container.querySelector("[data-body-indent]") as HTMLDivElement;
    let top = 0;
    Object.defineProperty(body, "clientHeight", { value: 100, configurable: true });
    Object.defineProperty(body, "scrollHeight", { value: 400, configurable: true });
    Object.defineProperty(body, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });

    // The reader left the other conversation part-way down its group.
    body.scrollTop = 200;
    rerender(view("group:b"));

    // A settled group opens at its top, not wherever the previous conversation sat.
    expect(body.scrollTop).toBe(0);
  });

  /** jsdom has no ResizeObserver and the global setup installs a no-op, so this suite records
   *  which elements a group's scrollport actually attaches to. */
  it("attaches the scrollport to a group the store restored open, and not to a closed one", () => {
    const original = globalThis.ResizeObserver;
    const observed: Element[] = [];
    class RecordingResizeObserver {
      constructor(_callback: ResizeObserverCallback) {}
      observe(element: Element): void {
        observed.push(element);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver =
      RecordingResizeObserver as unknown as typeof globalThis.ResizeObserver;
    try {
      const closed = renderGroup("standard");
      expect(observed).toHaveLength(0);
      closed.unmount();

      useTranscriptDisclosureStore.getState().setRowOpen("group:1", true);
      const { container } = render(
        <ChatProcessGroup
          group={group}
          summary={summary}
          policy={presentationPolicyFor("standard")}
          persistKey="group:1"
        >
          <p>member row</p>
        </ChatProcessGroup>,
      );

      expect(observed).toContain(container.querySelector("[data-body-indent]"));
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
});
