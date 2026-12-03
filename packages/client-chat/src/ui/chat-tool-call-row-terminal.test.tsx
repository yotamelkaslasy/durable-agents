import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatToolCallRow, toolConfigForName } from "./chat-tool-call-row.tsx";
import { toolRowVariant } from "@durable-agents/client-tools";

/**
 * The terminal row wiring: the generic tool row routes the six `terminal_*` names to the
 * ported upstream cards when `terminalToolView` decodes the committed `details` (plus the call's
 * arguments), and keeps the raw In/Out vocabulary for a failure or a payload it cannot read.
 * The card models and their rendering are covered by `client-tools`; this suite is the
 * `client-chat` mount contract (the collapsed label/summary, the disclosure body, the failure
 * fallback).
 */

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
});

/** The committed-details JSON type the row accepts. */
type ToolDetails = NonNullable<ToolCallView["details"]>;

const RUNNING = { kind: "running" } as const;

function tool(
  name: string,
  input: unknown,
  overrides: Partial<ToolCallView> & Pick<ToolCallView, "rowState">,
): ToolCallView {
  return { id: `call-${name}-1`, name, input: JSON.stringify(input), ...overrides };
}

/** The row's one disclosure trigger. */
function trigger(container: HTMLElement): HTMLElement {
  const button = container.querySelector("[data-disclosure-row]");
  if (!(button instanceof HTMLElement)) throw new Error("the row has no disclosure trigger");
  return button;
}

function expand(toolView: ToolCallView): HTMLElement {
  const { container } = render(<ChatToolCallRow tool={toolView} />);
  fireEvent.click(trigger(container));
  return container;
}

describe("the terminal rows' collapsed anatomy", () => {
  it("labels each name with upstream's title and summarises from the recorded arguments", () => {
    expect(toolConfigForName("terminal_open").label).toBe("Open terminal");
    expect(toolConfigForName("terminal_send").label).toBe("Terminal");
    expect(toolConfigForName("terminal_read").label).toBe("Read terminal");
    expect(toolConfigForName("terminal_list").label).toBe("List terminals");
    expect(toolConfigForName("terminal_signal").label).toBe("Signal terminal");
    expect(toolConfigForName("terminal_close").label).toBe("Close terminal");

    expect(toolConfigForName("terminal_open").describe({ type: "shell" })).toBe("shell");
    expect(toolConfigForName("terminal_send").describe({ sessionId: "t1", text: "ls" })).toBe("t1");
    expect(toolConfigForName("terminal_read").describe({ sessionId: "t1" })).toBe("t1");
    expect(toolConfigForName("terminal_list").describe({})).toBe("");
  });

  it("keeps the six names on the shell variant the row table already gave them", () => {
    for (const name of [
      "terminal_open",
      "terminal_send",
      "terminal_read",
      "terminal_list",
      "terminal_signal",
      "terminal_close",
    ])
      expect(toolRowVariant(name), name).toBe("bash");
  });

  it("renders the title and summary in the collapsed trigger", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool("terminal_send", { sessionId: "t1", text: "ls" }, { rowState: "ok" })}
      />,
    );
    expect(trigger(container).textContent).toContain("Terminal");
    expect(container.querySelector("[title='t1']")?.textContent).toBe("t1");
  });
});

describe("the terminal rows' expanded bodies", () => {
  it("mounts the foreground send card from the committed details and arguments", () => {
    const container = expand(
      tool(
        "terminal_send",
        { sessionId: "t1", text: "ls\n" },
        {
          rowState: "ok",
          details: {
            kind: "foreground",
            viewport: "file.txt\n",
            waitReason: "stdin_read",
            sessionStatus: { kind: "exited", exitCode: 0, signal: null },
            truncated: false,
          },
        },
      ),
    );

    const card = container.querySelector("[data-tool-terminal='send']");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("file.txt");
    expect(card?.textContent).toContain("Terminal t1");
    expect(card?.textContent).toContain("wait: stdin_read");
    expect(card?.textContent).toContain("Done");
  });

  it("mounts the background send receipt from the committed background arm", () => {
    const container = expand(
      tool(
        "terminal_send",
        { sessionId: "t1", text: "tail -f log", run_in_background: true },
        { rowState: "ok", details: { kind: "background", jobId: "job-7" } },
      ),
    );

    const card = container.querySelector("[data-tool-terminal='background']");
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Send to terminal t1 in background");
    expect(card?.textContent).toContain("started background job job-7");
    // The send block is not drawn for the background arm.
    expect(container.querySelector("[data-tool-terminal='send']")).toBeNull();
  });

  it("mounts every control receipt", () => {
    const open = expand(
      tool(
        "terminal_open",
        { type: "shell", name: "build" },
        {
          rowState: "ok",
          details: {
            sessionId: "t1",
            name: "build",
            type: "shell",
            status: RUNNING,
            motd: "da> ",
          },
        },
      ),
    );
    expect(open.querySelector("[data-tool-terminal='open']")?.textContent).toContain("Started");

    const read = expand(
      tool(
        "terminal_read",
        { sessionId: "t1" },
        {
          rowState: "ok",
          details: {
            text: "page",
            totalLines: 10,
            lineBegin: 1,
            lineEnd: 10,
            truncated: false,
          },
        },
      ),
    );
    expect(read.textContent).toContain("Lines 1–10 of 10");

    const list = expand(
      tool(
        "terminal_list",
        {},
        {
          rowState: "ok",
          details: [{ sessionId: "t1", type: "shell", pid: 4242, status: RUNNING }],
        },
      ),
    );
    expect(list.querySelector("[data-tool-terminal='list']")?.textContent).toContain("1 terminals");

    const signal = expand(
      tool(
        "terminal_signal",
        { sessionId: "t1", signal: "SIGINT" },
        { rowState: "ok", details: { delivered: true, targetPgid: 518 } },
      ),
    );
    expect(signal.textContent).toContain("Signal delivered");

    const close = expand(
      tool(
        "terminal_close",
        { sessionId: "t1" },
        { rowState: "ok", details: { sessionId: "t1", outcome: "closed" } },
      ),
    );
    expect(close.textContent).toContain("Closed");
  });

  it("draws the running card for a send that has not settled", () => {
    const container = expand(
      tool("terminal_send", { sessionId: "t1", text: "make test" }, { rowState: "running" }),
    );
    expect(container.querySelector("[data-tool-terminal='pending']")?.textContent).toContain(
      "make test",
    );
  });
});

describe("the terminal rows' fallbacks", () => {
  it("keeps the raw failure body for an error result instead of inventing a card", () => {
    const container = expand(
      tool(
        "terminal_open",
        { type: "shell" },
        {
          rowState: "error",
          output: "terminal refused",
          details: { code: "NO_BACKEND", error: "terminal refused" },
        },
      ),
    );
    expect(container.querySelector("[data-tool-terminal]")).toBeNull();
    expect(container.textContent).toContain("terminal refused");
  });

  it("keeps the In/Out body for a settled payload it cannot decode", () => {
    const container = expand(
      tool(
        "terminal_read",
        { sessionId: "t1" },
        { rowState: "ok", details: { nope: true } as ToolDetails },
      ),
    );
    expect(container.querySelector("[data-tool-terminal]")).toBeNull();
    expect(container.textContent).toContain("In");
  });
});

describe("the terminal exit capsule", () => {
  it("renders a settled session's non-zero exit after the summary", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool(
          "terminal_send",
          { sessionId: "t1", text: "make" },
          {
            rowState: "ok",
            details: {
              kind: "foreground",
              viewport: "",
              waitReason: "session_exit",
              sessionStatus: { kind: "exited", exitCode: 2, signal: null },
              truncated: false,
            },
          },
        )}
      />,
    );

    expect(container.querySelector("[data-exit-capsule]")?.textContent).toBe("Exit 2");
    expect(container.textContent).not.toContain("Exited with code 2");
  });

  it("states a signal-only session exit, which carries no code to show", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool(
          "terminal_send",
          { sessionId: "t1", text: "sleep 60" },
          {
            rowState: "ok",
            details: {
              kind: "foreground",
              viewport: "",
              waitReason: "session_exit",
              sessionStatus: { kind: "exited", exitCode: null, signal: "SIGTERM" },
              truncated: false,
            },
          },
        )}
      />,
    );

    expect(container.querySelector("[data-exit-capsule]")?.textContent).toBe("Signal SIGTERM");
  });

  it("draws none for a clean session exit", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool(
          "terminal_send",
          { sessionId: "t1", text: "true" },
          {
            rowState: "ok",
            details: {
              kind: "foreground",
              viewport: "done",
              waitReason: "session_exit",
              sessionStatus: { kind: "exited", exitCode: 0, signal: null },
              truncated: false,
            },
          },
        )}
      />,
    );
    expect(container.querySelector("[data-exit-capsule]")).toBeNull();
  });

  it("draws none for a failed tool call, which carries no session code", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool(
          "terminal_send",
          { sessionId: "t1", text: "make" },
          { rowState: "error", details: { code: "NO_BACKEND", error: "terminal refused" } },
        )}
      />,
    );
    expect(container.querySelector("[data-exit-capsule]")).toBeNull();
  });
});
