import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatToolCallShell } from "./chat-tool-call-shell.tsx";

/**
 * The reference's shell suite (`apps/web/src/features/ai/ui/chat-tool-call-shell.test.tsx:1-617`)
 * on this host's transport. The store cases are gone because the store is gone: live stdout is
 * `tool.live`, published by the host, so the card renders a field instead of subscribing. What
 * remains is the card's anatomy, its pills, the command and cwd readings, and the two output
 * paths — committed and live.
 */

const sheet = readFileSync(join(import.meta.dirname, "chat-tool-call-shell.module.css"), "utf8");
const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
});

function shell(partial: Partial<ToolCallView> & Pick<ToolCallView, "rowState">): ToolCallView {
  return { id: "bash-1", name: "bash", input: JSON.stringify({ command: "ls -la" }), ...partial };
}

describe("the collapsed shell line", () => {
  it("draws the command's first line and the accessible run state, never a visible mark", () => {
    render(
      <ChatToolCallShell
        tool={shell({ rowState: "running", input: JSON.stringify({ command: "ls -la" }) })}
      />,
    );

    // The summary slot now states the model's short label, else the command's first line;
    // the full command stays on the same slot's title (and in the card's head).
    const summary = document.querySelector("[data-tool-summary]");
    expect(summary?.textContent).toBe("ls -la");
    expect(summary?.getAttribute("title")).toBe("$ ls -la");
    // The user chose DSH's glyph-only row: the state is text for a screen reader only.
    expect(document.querySelector("[data-tool-status]")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Tool running");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("carries tool, state and variant on one root", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({ rowState: "running", input: JSON.stringify({ command: "pnpm build" }) })}
      />,
    );
    const root = container.querySelector("[data-variant='bash']");

    expect(root).not.toBeNull();
    expect(root?.getAttribute("data-tool")).toBe("bash");
    expect(root?.getAttribute("data-tool-state")).toBe("running");
    expect(sheet).toMatch(/\.command \{[^}]*flex: 1 1 auto;[^}]*text-overflow: ellipsis;/);
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });

  it("states a stopped run as Stopped and stays neutral, never Failed", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "stopped",
          outcome: "cancelled",
          input: JSON.stringify({ command: "pnpm test" }),
        })}
      />,
    );

    expect(container.textContent).toContain("Stopped");
    expect(document.querySelector("[data-tool-status]")).toBeNull();
    expect(container.textContent).not.toContain("Failed");
  });

  it("states a denied call as Denied", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "stopped",
          outcome: "denied",
          input: JSON.stringify({ command: "rm -rf /" }),
        })}
      />,
    );
    expect(container.textContent).toContain("Denied");
  });

  it("shows a pulsing Running cue while live output streams", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "running",
          input: JSON.stringify({ command: "pnpm build" }),
          live: { output: "compiling…" },
        })}
      />,
    );

    expect(screen.getByRole("button", { name: /Bash/ }).getAttribute("aria-expanded")).toBe(
      "false",
    );
    expect(container.textContent).toContain("Running…");
  });
});

/**
 * P7: the row's summary is the model's short `description`, with upstream's fallback order —
 * description → the command's first non-empty line → the tool's own name. The full command is
 * never lost: it stays on the summary slot's title, in the terminal card's head where Copy sits,
 * and the task-call body is untouched.
 */
describe("the summary line and the whole command", () => {
  const open = (): void => {
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
  };
  const summary = (): HTMLElement => document.querySelector("[data-tool-summary]") as HTMLElement;
  const head = (): HTMLElement => document.querySelector("[data-terminal-head]") as HTMLElement;
  const card = (): Element | null => document.querySelector("[data-terminal]");

  it("draws the model's short description as the summary and titles the command", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({
            command: "pnpm --filter client-chat build",
            description: "Build the chat client",
          }),
          details: { output: "built", exitCode: 0 },
        })}
      />,
    );

    expect(summary().textContent).toBe("Build the chat client");
    expect(summary().getAttribute("title")).toBe("$ pnpm --filter client-chat build");
  });

  it("falls back to the command's first non-empty line when there is no description", () => {
    const command = "\n\n  pnpm build\npnpm test";
    render(
      <ChatToolCallShell
        tool={shell({ rowState: "running", input: JSON.stringify({ command }) })}
      />,
    );

    expect(summary().textContent).toBe("pnpm build");
    // Still the whole command, not the one-line summary.
    expect(summary().getAttribute("title")).toBe(`$ ${command}`);
  });

  it("falls back to the tool's own name when the call carries neither", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "running",
          input: JSON.stringify({ run_in_background: true }),
        })}
      />,
    );

    expect(summary().textContent).toBe("bash");
  });

  it("keeps the full command in the card head and Copy while the body stays the same", async () => {
    const command = "pnpm --filter client-chat build";
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({ command, description: "Build the chat client" }),
          details: { output: "Building...\nbuilt", exitCode: 0 },
        })}
      />,
    );
    open();

    // The head still reads the command verbatim, and the body still draws the output lines.
    expect(within(head()).getByText(command)).toBeTruthy();
    expect(
      [...(card()?.querySelectorAll("[data-line]") ?? [])].map((line) => line.textContent),
    ).toEqual(["Building...", "built"]);
    // The Copy stand-in reads the raw output, never the new one-line summary.
    fireEvent.click(within(head()).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("Building...\nbuilt");
    await within(head()).findByRole("button", { name: "Copied" });
  });
});

describe("the terminal card", () => {
  const open = (): void => {
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
  };
  const card = (): Element | null => document.querySelector("[data-terminal]");
  const head = (): HTMLElement => document.querySelector("[data-terminal-head]") as HTMLElement;

  it("renders the committed output as the card's lines, in order", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "make test" }),
          details: { output: "building\nlink step\nmake: Error 1", exitCode: 1 },
          diagnostics: [{ severity: "error", message: "exit_code: 1" }],
        })}
      />,
    );
    open();

    const terminal = card();
    expect(terminal).toBeTruthy();
    expect(
      [...(terminal?.querySelectorAll("[data-line]") ?? [])].map((line) => line.textContent),
    ).toEqual(["building", "link step", "make: Error 1"]);
    // The diagnostic stays the trigger's failure line; the synthesized
    // `Exited with code 1` sentence is gone because the capsule carries the code.
    expect(terminal?.parentElement?.textContent).not.toContain("Exited with code 1");
    expect(document.querySelector("[data-exit-capsule]")?.textContent).toBe("Exit 1");
    expect(document.querySelector("[data-tool-error-line]")?.textContent).toBe("exit_code: 1");
  });

  it("tones a stderr line apart from stdout inside the same surface", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "make test" }),
          // The raw result text is where the reference's `stderr` reading comes from when the
          // host records no structured shell result.
          output: JSON.stringify({ exitCode: 1, stdout: "building", stderr: "make: Error 1" }),
        })}
      />,
    );
    open();

    const terminal = card();
    expect(
      [...(terminal?.querySelectorAll("[data-line]") ?? [])].map((line) => line.textContent),
    ).toEqual(["building", "make: Error 1"]);
    expect(terminal?.querySelector("[data-line][data-tone='error']")?.textContent).toBe(
      "make: Error 1",
    );
  });

  it("draws the command and Copy in the head and no In/Out labels", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({ command: "make test" }),
          details: { output: "Building...", exitCode: 1 },
        })}
      />,
    );
    open();

    expect(screen.queryByText("In")).toBeNull();
    expect(screen.queryByText("Out")).toBeNull();
    expect(within(head()).getByText("make test")).toBeTruthy();
    expect(head().querySelector("[data-slot='pill']")?.textContent).toBe("Exit 1");
    expect(within(head()).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(card()?.querySelector("[data-terminal-scroll]")).not.toBeNull();
    expect(card()?.textContent).toContain("Building...");
  });

  it("offers no pill for a clean exit and states a stopped run instead of a code", () => {
    const clean = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({ command: "echo hi" }),
          details: { output: "hi", exitCode: 0 },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
    expect(head().querySelector("[data-slot='pill']")).toBeNull();
    clean.unmount();

    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "stopped",
          outcome: "cancelled",
          input: JSON.stringify({ command: "sleep 10" }),
          details: { output: "", exitCode: -1 },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
    expect(head().querySelector("[data-slot='pill']")?.textContent).toBe("Stopped");
  });

  it("has no cap pill at all: truncation is the card's marker, never the row's status", () => {
    // The reference's `shellPill` has no cap branch — the capped sentence is its *status label*,
    // derived from its own payload's exit-`-1` kill, which this host cannot produce. So a
    // truncated result with no outcome states its exit code and nothing more, and the
    // truncation reaches the reader through the terminal card's own cap marker.
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "stopped",
          input: JSON.stringify({ command: "cat big.log" }),
          details: { output: "a".repeat(100), exitCode: -1, truncated: true },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));

    const head = document.querySelector("[data-terminal-head]");
    expect(head?.querySelector("[data-slot='pill']")?.textContent).toBe("Exit -1");
    expect(head?.textContent).not.toContain("Output capped");
    // The neutral state is a word on the row, not a mark; a settled row announces nothing.
    expect(document.querySelector("[data-tool-status]")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("keeps a recorded Stop ahead of the exit code, which is the reference's own ordering", () => {
    // A reader's Stop is the authoritative word even when the result was also truncated.
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "stopped",
          outcome: "cancelled",
          input: JSON.stringify({ command: "cat big.log" }),
          details: { output: "a".repeat(100), exitCode: -1, truncated: true },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
    expect(document.querySelector("[data-slot='pill']")?.textContent).toBe("Stopped");
  });

  it("renders the in-card placeholder when a settled command printed nothing", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({ command: "true" }),
          details: { output: "", exitCode: 0 },
        })}
      />,
    );
    open();

    expect(card()?.querySelector("[data-empty]")?.textContent).toBe("Completed — no output");
    expect(card()?.querySelector("[data-terminal-scroll]")).toBeNull();
  });

  it("copies the raw stdout plus stderr from the head, never the rendered tree", async () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "make test" }),
          output: "Building...\nmake: Error 1",
        })}
      />,
    );
    open();

    fireEvent.click(within(head()).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("Building...\nmake: Error 1");
    await within(head()).findByRole("button", { name: "Copied" });
  });

  it("copies the command as the stand-in before any output exists", () => {
    render(
      <ChatToolCallShell
        tool={shell({ rowState: "running", input: JSON.stringify({ command: "pnpm build" }) })}
      />,
    );
    open();

    fireEvent.click(within(head()).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("pnpm build");
  });

  it("puts live output in the same card, with the run state on the dot", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "running",
          input: JSON.stringify({ command: "pnpm build" }),
          live: { output: "compiling…" },
        })}
      />,
    );
    open();

    expect(head().querySelector("[data-state='ongoing']")).not.toBeNull();
    expect(card()?.querySelector("[data-terminal-scroll]")?.textContent).toContain("compiling…");
  });

  it("states the harness's drop counts as the continuation hint", () => {
    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "running",
          input: JSON.stringify({ command: "pnpm build" }),
          live: { output: "tail only", droppedLines: 120 },
        })}
      />,
    );
    open();

    expect(card()?.textContent).toContain("Output truncated · 120 earlier lines hidden");
  });

  it("draws no live surface at all when the host publishes none", () => {
    render(
      <ChatToolCallShell
        tool={shell({ rowState: "running", input: JSON.stringify({ command: "pnpm build" }) })}
      />,
    );
    open();

    // A running call with nothing printed is the banner-only card: no body box, no placeholder.
    expect(document.querySelector("[data-terminal-scroll]")).toBeNull();
    expect(screen.queryByText("Running…")).toBeNull();
  });
});

describe("the failure line", () => {
  it("prints the first non-empty line of a diagnostic, not the whole sentence", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "ls nope" }),
          output: "\n\nls: cannot access\nand more",
          diagnostics: [{ severity: "error", message: "\n\nls: cannot access\nand more" }],
        })}
      />,
    );

    const line = container.querySelector("[data-tool-error-line]");
    expect(line?.textContent).toBe("ls: cannot access");
    expect(line?.getAttribute("title")).toBe("\n\nls: cannot access\nand more");
    // One shared sheet with the generic row, so the two cannot drift.
    expect(line?.className).toContain("failureLine");
  });

  it("prefers a diagnostic's sentence over the raw result text", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "ls nope" }),
          output: "raw text",
          diagnostics: [{ severity: "error", message: "exit_code: 2" }],
        })}
      />,
    );

    expect(container.querySelector("[data-tool-error-line]")?.textContent).toBe("exit_code: 2");
  });
});

describe("the failed-exit capsule", () => {
  const capsule = (): Element | null => document.querySelector("[data-exit-capsule]");

  it("states a failed settled code after the summary and drops the repeated sentence", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          input: JSON.stringify({ command: "make test" }),
          details: { output: "boom", exitCode: 2 },
        })}
      />,
    );

    expect(capsule()?.textContent).toBe("Exit 2");
    expect(container.textContent).not.toContain("Exited with code 2");
    expect(document.querySelector("[data-tool-summary]")?.nextElementSibling).toBe(capsule());
  });

  it("draws none for a clean exit or a timeout", () => {
    const clean = render(
      <ChatToolCallShell
        tool={shell({ rowState: "ok", details: { output: "hi", exitCode: 0 } })}
      />,
    );
    expect(capsule()).toBeNull();
    clean.unmount();

    render(
      <ChatToolCallShell
        tool={shell({
          rowState: "error",
          details: { output: "", exitCode: 124, timedOut: true },
        })}
      />,
    );
    expect(capsule()).toBeNull();
  });

  it("states a terminating signal when the shell recorded no exit code", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          details: { output: "", exitCode: null, signal: "SIGTERM" },
        })}
      />,
    );

    expect(capsule()?.textContent).toBe("Signal SIGTERM");
    // The card's head pill states the same fact; it never claims a missing code
    // once the shell has reported the signal behind it.
    fireEvent.click(screen.getByRole("button", { name: /Bash/ }));
    const head = document.querySelector("[data-terminal-head]");
    expect(head?.querySelector("[data-slot='pill']")?.textContent).toBe("Signal SIGTERM");
    expect(container.textContent).not.toContain("No exit code");
  });

  it("draws none for a denied or stopped run", () => {
    for (const outcome of ["denied", "cancelled"] as const) {
      const { unmount } = render(
        <ChatToolCallShell
          tool={shell({
            rowState: "stopped",
            outcome,
            details: { output: "", exitCode: 1 },
          })}
        />,
      );
      expect(capsule(), outcome).toBeNull();
      unmount();
    }
  });

  it("draws none while the call is still running", () => {
    render(
      <ChatToolCallShell tool={shell({ rowState: "running", live: { output: "partial" } })} />,
    );
    expect(capsule()).toBeNull();
  });
});

describe("the running shimmer", () => {
  it("wraps a preparing or running row's line in one shimmer", () => {
    for (const rowState of ["preparing", "running"] as const) {
      const { container, unmount } = render(
        <ChatToolCallShell
          tool={shell({ rowState, input: JSON.stringify({ command: "pnpm build" }) })}
        />,
      );
      const shimmer = container.querySelector("[data-shimmer]");
      expect(shimmer, rowState).not.toBeNull();
      // The real content is the first child and stays outside the aria-hidden decoration.
      const real = shimmer?.firstElementChild;
      expect(real?.getAttribute("aria-hidden"), rowState).toBeNull();
      expect(real?.querySelector("[data-tool-summary]")?.textContent, rowState).toBe("pnpm build");
      unmount();
    }
  });

  it("renders no decorative copy once the call settles", () => {
    const { container } = render(
      <ChatToolCallShell
        tool={shell({
          rowState: "ok",
          input: JSON.stringify({ command: "pnpm build" }),
          details: { output: "done", exitCode: 0 },
        })}
      />,
    );
    expect(container.querySelector("[data-shimmer]")).toBeNull();
    expect(container.querySelector("[data-tool-summary]")?.textContent).toBe("pnpm build");
  });
});
