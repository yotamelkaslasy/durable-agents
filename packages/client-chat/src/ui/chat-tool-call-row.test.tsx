import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolCallView } from "@durable-agents/contracts";

import { ChatMessageList } from "./chat-message-list.tsx";
import { ChatCodeModeEvents } from "./chat-code-mode-events.tsx";
import { codeModeEventsFromActivity } from "./code-mode-activity.ts";
import {
  ChatToolCallRow,
  codeModeProgram,
  diffStatOf,
  gitStatusSummary,
  toolConfigForName,
} from "./chat-tool-call-row.tsx";
import { toolRowVariant } from "@durable-agents/client-tools";
import listStyles from "./chat-message-list.module.css";

/**
 * The reference's row suite (`apps/web/src/features/ai/ui/chat-tool-call-row.test.ts:1-305`)
 * retyped onto `ToolCallView`: the config table, the variant axis, the collapsed anatomy, the
 * three root attributes, the diff counts, the glyph-only run state, and Code Mode.
 *
 * Where the reference derives the row state on the page, this suite hands it in — that is the
 * seam (`chat-tool-call-status-dot.test.tsx` owns the tone/label table).
 */

const sheet = readFileSync(join(import.meta.dirname, "chat-tool-call-row.module.css"), "utf8");

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  writeText.mockClear();
  Object.assign(navigator, { clipboard: { writeText } });
});

function tool(partial: Partial<ToolCallView> & Pick<ToolCallView, "name">): ToolCallView {
  return { id: `${partial.name}-1`, rowState: "running", input: "{}", ...partial };
}

const REGISTERED = [
  "read",
  "read_file",
  "list_files",
  "glob_files",
  "grep_files",
  "git_status",
  "git_diff",
  "write",
  "write_file",
  "edit",
  "edit_file",
  "codemode",
  "todo_write",
  "ask_user_question",
  "present",
  "wait_agent",
  "list_agents",
  "interrupt_agent",
  "send_message",
  "job_list",
  "job_kill",
  "memory",
  "skill_manage",
  "web_fetch",
  "subagent",
  "subagent_fork",
  "exit_plan_mode",
  "working_directory",
  "create_worktree",
  "get_goal",
  "create_goal",
  "update_goal",
  "schedule_create",
  "schedule_list",
  "schedule_view",
  "schedule_edit",
  "reload_host",
  "read_tool_output",
  "terminal_open",
  "terminal_send",
  "terminal_read",
  "terminal_signal",
  "terminal_close",
  "terminal_list",
  "lsp",
];

const DEAD = ["load_skill", "read_skill_resource", "", "mystery_tool"];

describe("toolConfigForName", () => {
  it("maps every registered name to a non-fallback config with a label", () => {
    const pairs = new Set<string>();
    for (const name of REGISTERED) {
      const config = toolConfigForName(name);
      expect(config.label, name).not.toBe("Tool");
      expect(config.label.length).toBeGreaterThan(0);
      expect(config.icon, name).toBeDefined();
      pairs.add(`${name}:${config.label}`);
    }
    // The two file-writing names share one label on purpose; everything else is distinct.
    expect(pairs.size).toBe(REGISTERED.length);
    expect(toolConfigForName("write").label).toBe(toolConfigForName("write_file").label);
  });

  it("leaves the shell out of the row map: the shell row owns the one label", () => {
    // The message list routes shell parts to ChatToolCallShell, so a shell config here
    // would be dead weight.
    expect(toolConfigForName("bash").label).toBe("Tool");
    expect(toolConfigForName("shell_run").label).toBe("Tool");
  });

  it("resolves dead names to the fallback config", () => {
    for (const name of DEAD) {
      const config = toolConfigForName(name);
      expect(config.label, name).toBe("Tool");
      expect(config.describe({ path: "x" }), name).toBe("");
    }
  });

  it("reads the path key for the file tools and names the two control rows", () => {
    expect(toolConfigForName("read").describe({ path: "src/a.ts" })).toBe("src/a.ts");
    expect(toolConfigForName("git_diff").describe({ path: "src/x.ts" })).toBe("src/x.ts");
    expect(toolConfigForName("edit").describe({ path: "src/b.ts" })).toBe("src/b.ts");
    expect(toolConfigForName("todo_write").label).toBe("Todo");
    expect(toolConfigForName("ask_user_question").label).toBe("Question");
    expect(toolConfigForName("present").label).toBe("Deliverables");
  });

  it("labels the search tools and describes them by pattern and path", () => {
    expect(toolConfigForName("glob_files").label).toBe("Find Files");
    expect(toolConfigForName("grep_files").label).toBe("Search Files");
    expect(toolConfigForName("glob_files").describe({ pattern: "**/*.ts" })).toBe("**/*.ts");
    expect(toolConfigForName("glob_files").describe({ pattern: "**/*.ts", path: "src" })).toBe(
      "**/*.ts in src",
    );
    expect(toolConfigForName("grep_files").describe({ pattern: "TODO", path: "apps/web" })).toBe(
      "TODO in apps/web",
    );
    expect(toolConfigForName("grep_files").describe({})).toBe("");
  });

  it("summarizes git_status output for the collapsed trigger", () => {
    expect(gitStatusSummary({ branch: "main", dirty: ["a.ts", "b.ts"] })).toBe("main · 2 dirty");
    expect(gitStatusSummary({ branch: "main", dirty: [] })).toBe("main");
    expect(gitStatusSummary({ branch: null, dirty: ["a.ts"] })).toBe("1 dirty");
    expect(gitStatusSummary({})).toBe("");
    expect(gitStatusSummary(null)).toBe("");
    expect(gitStatusSummary({ branch: "  ", dirty: ["a.ts", 7] })).toBe("1 dirty");
    // A capped dirty list reports the real total instead of reading as complete.
    expect(
      gitStatusSummary({ branch: "main", dirty: ["a.ts"], dirtyTotal: 41, dirtyTruncated: true }),
    ).toBe("main · 41+ dirty files");
    expect(
      toolConfigForName("git_status").describeOutput?.({ branch: "main", dirty: ["a.ts"] }),
    ).toBe("main · 1 dirty");
  });

  it("labels Worktree and describes the requested branch and source", () => {
    const config = toolConfigForName("create_worktree");
    expect(config.label).toBe("Worktree");
    expect(config.describe({ name: "auth-spike" })).toBe("auth-spike from HEAD");
    expect(config.describe({ name: "auth-spike", from: "v1.2.3" })).toBe("auth-spike from v1.2.3");
    expect(config.describe({})).toBe("");
  });

  it("describes a worktree result with its branch short commit and optional pool count", () => {
    const describe = toolConfigForName("create_worktree").describeOutput;
    const result = {
      path: "/srv/project/.agents/worktrees/auth-spike",
      branch: "auth-spike",
      baseCommit: "123456789abcdef",
    };
    expect(describe?.({ ...result, poolCount: 2 })).toBe(
      "auth-spike at 1234567 · 2 checkouts in the pool",
    );
    expect(describe?.(result)).toBe("auth-spike at 1234567");
    expect(describe?.({ ...result, poolCount: 0 })).toContain("0 checkouts in the pool");
    expect(describe?.({})).toBe("");
  });

  it("summarizes a recorded present as a basename or a count", () => {
    expect(
      toolConfigForName("present").describeOutput?.({ files: [{ path: "out/report.html" }] }),
    ).toBe("report.html");
    expect(
      toolConfigForName("present").describeOutput?.({ files: [{ path: "a" }, { path: "b" }] }),
    ).toBe("2 files");
    expect(toolConfigForName("present").describeOutput?.({ files: [] })).toBe("");
    expect(toolConfigForName("present").describeOutput?.("not json")).toBe("");
  });
});

describe("the variant axis and the collapsed anatomy", () => {
  it("classifies every name into the seven-value vocabulary", () => {
    expect(toolRowVariant("read")).toBe("read");
    expect(toolRowVariant("read_file")).toBe("read");
    expect(toolRowVariant("list_files")).toBe("read");
    expect(toolRowVariant("git_diff")).toBe("read");
    expect(toolRowVariant("glob_files")).toBe("search");
    expect(toolRowVariant("grep_files")).toBe("search");
    expect(toolRowVariant("bash")).toBe("bash");
    expect(toolRowVariant("shell_run")).toBe("bash");
    expect(toolRowVariant("terminal_read")).toBe("bash");
    expect(toolRowVariant("write")).toBe("write");
    expect(toolRowVariant("write_file")).toBe("write");
    expect(toolRowVariant("edit")).toBe("edit");
    expect(toolRowVariant("edit_file")).toBe("edit");
    expect(toolRowVariant("execute_typescript")).toBe("code");
    // This host's pi-durable Code Mode producer lands on the same row variant.
    expect(toolRowVariant("codemode")).toBe("code");
    expect(toolRowVariant("git_status")).toBe("others");
    expect(toolRowVariant("todo_write")).toBe("others");
    expect(toolRowVariant("")).toBe("others");
  });

  it("carries tool, state and variant on one root, with the state read verbatim", () => {
    const read = render(
      <ChatToolCallRow tool={tool({ name: "read", input: JSON.stringify({ path: "x" }) })} />,
    );
    const root = read.container.querySelector("[data-variant='read']");

    expect(root).not.toBeNull();
    expect(root?.getAttribute("data-tool")).toBe("read");
    expect(root?.getAttribute("data-tool-state")).toBe("running");
    read.unmount();

    const todo = render(<ChatToolCallRow tool={tool({ name: "todo_write" })} />);
    expect(todo.container.querySelector("[data-variant='others']")).not.toBeNull();
  });

  it("renders the shared collapsed line and its non-shrinking suffix slot", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({ name: "read", input: JSON.stringify({ path: "src/a.ts" }) })}
        summarySuffix="+2"
      />,
    );

    const trigger = screen.getByRole("button", { name: /Read File/ });
    expect(trigger.textContent).toContain("Read File");
    const summary = container.querySelector("[title='src/a.ts']");
    expect(summary?.textContent).toBe("src/a.ts");
    // The 2x2 dot is decorative and paints a role token, never a literal colour.
    const dot = summary?.previousElementSibling;
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(sheet).toMatch(/\.sep \{[^}]*width: 2px;[^}]*height: 2px;/);
    expect(sheet).toMatch(/\.sep \{[^}]*border-radius: var\(--da-radius-full\)/);
    expect(sheet).toMatch(/\.sep \{[^}]*var\(--da-muted-foreground\)/);
    // The summary fills the line and clips before the suffix does.
    expect(sheet).toMatch(/\.target \{[^}]*flex: 1 1 auto;[^}]*text-overflow: ellipsis;/);
    const suffix = container.querySelector("[data-tool-suffix]");
    expect(suffix?.textContent).toBe("+2");
    expect(sheet).toMatch(/\.summarySuffix \{[^}]*flex: none;[^}]*white-space: nowrap;/);
    expect(sheet).not.toContain("--dc-");
    expect(sheet).not.toContain("dashboard-chat");
  });
});

describe("the row shape", () => {
  it("shows the git change counts beside the target of an edit row", () => {
    render(
      <ChatToolCallRow
        tool={tool({
          name: "edit",
          input: JSON.stringify({ path: "src/a.ts" }),
          details: { diff: "--- a/src/a.ts\n+++ b/src/a.ts\n-old\n+new\n+more" },
        })}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Edit File/ });
    expect(trigger.textContent).toContain("src/a.ts");
    expect(trigger.textContent).toContain("+2");
    expect(trigger.textContent).toContain("-1");
  });

  it("counts a unified diff's added and removed lines, ignoring the file header", () => {
    expect(diffStatOf("--- a/x\n+++ b/x\n-old\n+new\n+more")).toEqual({ added: 2, removed: 1 });
    expect(diffStatOf("--- a/x\n+++ b/x\n context only")).toBeNull();
    expect(diffStatOf("")).toBeNull();
  });

  it("draws no visible run-state mark: the code-mode row keeps the accessible state only", () => {
    const read = render(
      <ChatToolCallRow tool={tool({ name: "read", input: JSON.stringify({ path: "x" }) })} />,
    );
    expect(document.querySelector("[data-tool-status]")).toBeNull();
    read.unmount();

    render(
      <ChatToolCallRow tool={tool({ name: "codemode", input: JSON.stringify({ code: "x" }) })} />,
    );
    // The row's mark is gone for every row kind; the state is the polite status region.
    expect(document.querySelector("[data-tool-status]")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Tool running");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the path plain text and copies it from the row's accessory", async () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({ name: "read", input: JSON.stringify({ path: "src/a.ts" }) })}
      />,
    );
    const path = container.querySelector("[data-tool-path]") as HTMLElement;
    const row = screen.getByRole("button", { name: /Read File/ });
    const copy = screen.getByRole("button", { name: "Copy path" });

    // The path is text inside the toggle target: no role, no tab stop, no handler.
    expect(path.getAttribute("role")).toBeNull();
    expect(path.getAttribute("tabindex")).toBeNull();
    expect(row.contains(path)).toBe(true);
    expect(screen.queryByRole("link")).toBeNull();
    // The control is the accessory, outside the target and its own focus stop.
    expect(row.contains(copy)).toBe(false);

    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("src/a.ts"));
    expect(row.getAttribute("aria-expanded")).toBe("false");

    // The accessory is a real button — Enter/Space are the browser's own activation — and
    // its check is the row's only "Copied" cue.
    expect(copy.tagName).toBe("BUTTON");
    await waitFor(() => expect(copy.getAttribute("aria-label")).toBe("Copied"));
    expect(container.querySelector("[data-tool-path-copied]")).toBeNull();
  });

  it("offers the path control on a file tool and never on a pattern tool", () => {
    const pattern = render(
      <ChatToolCallRow
        tool={tool({ name: "grep_files", input: JSON.stringify({ pattern: "needle" }) })}
      />,
    );
    expect(pattern.container.querySelector("[data-tool-path]")).toBeNull();
    expect(pattern.container.textContent).toContain("needle");
    expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull();
  });
});

/**
 * W8's view half: the host produces `list_files`, `glob_files` and `grep_files` with exactly the
 * details shapes `file-tool-view.ts` reads (`apps/backend/src/tools/search.ts`). These cases feed
 * the host's own documents through the row, so each card is proven against the producer rather
 * than against a fixture invented for the row — and the unknown-name fallback stays raw.
 */
describe("the host's search results render their cards", () => {
  it("draws list_files' entries, with directories marked", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "list_files",
          rowState: "ok",
          input: JSON.stringify({ path: "src" }),
          details: {
            entries: [
              { path: "src", name: "src", kind: "dir" },
              { path: "src/a.ts", name: "a.ts", kind: "file" },
            ],
            total: 2,
            truncated: false,
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /List Files/ }));

    const labels = [...container.querySelectorAll("[data-slot='path-label']")];
    expect(labels.map((label) => label.getAttribute("title"))).toEqual(["src/", "src/a.ts"]);
    // The entries card marks a directory with the reference's trailing slash.
    expect(container.textContent).toContain("src/");
  });

  it("draws glob_files' paths with the host's total and cap", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "glob_files",
          rowState: "ok",
          input: JSON.stringify({ pattern: "**/*.ts" }),
          details: { paths: ["src/a.ts", "src/b.ts"], total: 40, truncated: true },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Find Files/ }));

    expect(container.textContent).toContain("Showing the first 2 of 40 paths");
    const labels = [...container.querySelectorAll("[data-slot='path-label']")];
    expect(labels.map((label) => label.getAttribute("title"))).toEqual(["src/a.ts", "src/b.ts"]);
    // A capped card names the way back to the rest, from the recorded counts alone.
    expect(container.querySelector("[data-tool-recovery]")?.textContent).toContain(
      "Narrow the pattern or the path to see the rest.",
    );
  });

  it("draws grep_files' matches with their line numbers, grouped by file", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "grep_files",
          rowState: "ok",
          input: JSON.stringify({ pattern: "needle" }),
          details: {
            matches: [
              { path: "src/a.ts", lineNumber: 3, line: "const needle = 1" },
              { path: "src/b.ts", lineNumber: 7, line: "needle()" },
            ],
            total: 2,
            truncated: false,
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Search Files/ }));

    expect(container.textContent).toContain("2 matches in 2 files");
    expect(container.textContent).toContain("const needle = 1");
    expect(container.textContent).toContain("needle()");
    const labels = [...container.querySelectorAll("[data-slot='path-label']")];
    expect(labels.map((label) => label.getAttribute("title"))).toEqual(["src/a.ts", "src/b.ts"]);
    expect(container.querySelector("[data-tool-recovery]")).toBeNull();
  });

  it("keeps the unknown-name fallback: a raw payload, never a typed card", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "mystery_tool",
          rowState: "ok",
          input: "{}",
          details: { mystery: true },
        })}
      />,
    );

    // The row names the call it does not know, instead of borrowing another kind's label.
    fireEvent.click(screen.getByRole("button", { name: /mystery_tool/ }));

    expect(container.querySelector("[data-variant='others']")).not.toBeNull();
    expect(container.querySelector("[data-tool-details]")).not.toBeNull();
    expect(container.textContent).toContain("mystery");
    expect(container.querySelector("[data-slot='path-label']")).toBeNull();
    expect(container.querySelector("[data-tool-recovery]")).toBeNull();
  });
});

describe("Code Mode", () => {
  const program = "const answer: number = 42\nreturn answer";

  it("reads the program out of the host's code argument", () => {
    // The host's `codemode` tool names its script argument `code`.
    expect(codeModeProgram({ code: program })).toBe(program);
    expect(codeModeProgram('{"code":"y"}')).toBe("y");
    expect(codeModeProgram({ code: "   " })).toBeNull();
    // The reference's client-only tool has no producer here, so its key reads nothing.
    expect(codeModeProgram({ typescriptCode: program })).toBeNull();
    expect(codeModeProgram({})).toBeNull();
    expect(codeModeProgram(null)).toBeNull();
  });

  it("renders the program and never the argument JSON", async () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "codemode",
          input: JSON.stringify({ code: program }),
        })}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Run Code/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).not.toContain('"code"');

    fireEvent.click(trigger);
    await waitFor(() => {
      expect(container.querySelector("[data-da-code-block]")?.textContent).toContain(
        "const answer: number = 42",
      );
    });
    // The envelope stays dropped once the body is open.
    expect(container.textContent).not.toContain('"code"');
  });

  const calls = [
    { id: 1, name: "read", args: '{"path":"a.ts"}', status: "ok", durationMs: 12 },
    { id: 2, name: "bash", args: '{"command":"ls"}', status: "error", error: "exit 1" },
    { id: 3, name: "edit", args: "{}", status: "cancelled" },
  ] as const;

  const settledScript = (): ToolCallView =>
    tool({
      name: "codemode",
      rowState: "ok",
      input: JSON.stringify({ code: program }),
      output: "script done",
      details: { calls: [...calls] },
    });

  it("nests each call as its real tool row, visible while the parent is closed", () => {
    const { container } = render(<ChatToolCallRow tool={settledScript()} />);

    // DSH's tree: the parent's own body is closed, and the call rows are still readable.
    const trigger = screen.getByRole("button", { name: /Run Code/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const lines = [...container.querySelectorAll("[data-codemode-call]")];
    expect(lines.map((line) => line.getAttribute("data-call-status"))).toEqual([
      "ok",
      "error",
      "cancelled",
    ]);
    // The real row kinds, not a bespoke line: the row's own label, decoded target and state.
    expect(
      lines.map((line) => line.querySelector("[data-tool]")?.getAttribute("data-tool")),
    ).toEqual(["read", "bash", "edit"]);
    expect(lines[0]?.textContent).toContain("Read File");
    expect(lines[0]?.textContent).toContain("a.ts");
    expect(lines[0]?.querySelector("[data-tool-suffix]")?.textContent).toBe("12 ms");
    // The shell row is the Bash card, exactly as the same call draws at the top level.
    expect(lines[1]?.querySelector("[data-tool]")?.getAttribute("data-variant")).toBe("bash");
    expect(lines[1]?.textContent).toContain("Bash");
    expect(lines[1]?.textContent).toContain("ls");
    // A failed call keeps its recorded error as its failure line.
    expect(lines[1]?.textContent).toContain("exit 1");
    expect(lines[2]?.textContent).toContain("Edit File");
  });

  it("shows a nested call's path and explicit legacy result absence when opened", () => {
    const { container } = render(<ChatToolCallRow tool={settledScript()} />);

    const readLine = [...container.querySelectorAll("[data-codemode-call]")][0] as HTMLElement;
    fireEvent.click(within(readLine).getByRole("button", { name: /Read File/ }));
    expect(readLine.textContent).toContain("a.ts");
    expect(readLine.textContent).toContain("Result not recorded");
    expect(readLine.textContent).not.toContain('"path"');
  });

  it("opens a nested shell call as the Bash card, with the unrecorded result stated", () => {
    const { container } = render(<ChatToolCallRow tool={settledScript()} />);

    const bashLine = [...container.querySelectorAll("[data-codemode-call]")][1] as HTMLElement;
    fireEvent.click(within(bashLine).getByRole("button"));
    // The recorded error is this call's only result half, and the card states it.
    expect(bashLine.textContent).toContain("ls");
    expect(bashLine.textContent).toContain("exit 1");
  });

  it("draws the script's own output, never its calls envelope, in DSH's two surfaces", async () => {
    const { container } = render(<ChatToolCallRow tool={settledScript()} />);
    fireEvent.click(screen.getByRole("button", { name: /Run Code/ }));
    await waitFor(() => {
      expect(container.querySelector("[data-da-code-block]")).not.toBeNull();
    });

    // The program's surface is labelled by its language, then the output's OUT surface.
    expect(container.querySelector("[data-code-block-banner]")?.textContent).toContain(
      "typescript",
    );
    expect(container.querySelector("[data-code-out]")?.textContent).toContain("OUT");
    expect(container.textContent).toContain("script done");
    expect(container.textContent).not.toContain('"calls"');
  });

  it("renders no call rows for an absent or malformed details", async () => {
    for (const details of [undefined, { calls: "nope" }, { calls: [null, { name: 4 }] }]) {
      const { container, unmount } = render(
        <ChatToolCallRow
          tool={tool({
            name: "codemode",
            rowState: "ok",
            input: JSON.stringify({ code: program }),
            ...(details === undefined
              ? {}
              : { details: details as unknown as NonNullable<ToolCallView["details"]> }),
          })}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: /Run Code/ }));
      await waitFor(() => {
        expect(container.querySelector("[data-da-code-block]")).not.toBeNull();
      });
      expect(container.querySelector("[data-codemode-call]")).toBeNull();
      unmount();
    }
  });

  it("counts the calls on the collapsed row", () => {
    const { container, unmount } = render(<ChatToolCallRow tool={settledScript()} />);
    expect(container.querySelector("[data-tool-suffix]")?.textContent).toBe("3 calls");
    unmount();

    const single = render(
      <ChatToolCallRow
        tool={tool({
          name: "codemode",
          rowState: "ok",
          input: JSON.stringify({ code: program }),
          details: { calls: [{ id: 1, name: "read", args: "{}", status: "ok" }] },
        })}
      />,
    );
    expect(single.container.querySelector("[data-tool-suffix]")?.textContent).toBe("1 call");
  });

  it("reads the model's description as the run's title before the call count", () => {
    const description = "Read host-skills definition";
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "codemode",
          rowState: "ok",
          input: JSON.stringify({ code: program, description }),
          details: { calls: [...calls] },
        })}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Run Code/ });
    expect(trigger.textContent).toContain("Run Code");
    expect(trigger.textContent).toContain(description);
    // The sentence is the row's target slot; the execution count keeps its suffix.
    expect(container.querySelector(`[title='${description}']`)).not.toBeNull();
    expect(container.querySelector("[data-tool-suffix]")?.textContent).toBe("3 calls");
  });

  it("takes the first non-empty line of a multi-line description", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "codemode",
          rowState: "ok",
          input: JSON.stringify({
            code: program,
            description: "\n  Read the header\nThen the body",
          }),
        })}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Run Code/ });
    expect(trigger.textContent).toContain("Read the header");
    expect(trigger.textContent).not.toContain("Then the body");
    expect(container.querySelector("[title='Read the header']")).not.toBeNull();
  });

  it("reads the description through the row config and leaves it empty when absent", () => {
    expect(toolConfigForName("codemode").describe({ code: program, description: "Run it" })).toBe(
      "Run it",
    );
    expect(toolConfigForName("codemode").describe({ code: program })).toBe("");
    expect(toolConfigForName("codemode").describe({ code: program, description: "   " })).toBe("");
    expect(toolConfigForName("codemode").describe({ code: program, description: 7 })).toBe("");
  });

  it("does not invent a title for an older call without a description", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({ name: "codemode", rowState: "ok", input: JSON.stringify({ code: program }) })}
      />,
    );

    // The pinned row before the description field: the label alone, no target slot.
    expect(screen.getByRole("button", { name: /Run Code/ }).textContent).toBe("Run Code");
    expect(container.querySelector("[title='']")).toBeNull();
  });

  it("hands the live strip's calls to the settled body without drawing them twice", async () => {
    const live = render(
      <>
        <ChatCodeModeEvents
          events={codeModeEventsFromActivity([{ callId: "c1", name: "read", status: "running" }])}
        />
        <ChatToolCallRow
          tool={tool({
            name: "codemode",
            rowState: "running",
            input: JSON.stringify({ code: program }),
          })}
        />
      </>,
    );
    // While the script runs, the strip above the composer is the one surface: an uncommitted
    // result carries no details, so the row's body has nothing to add.
    expect(screen.getByLabelText("Code Mode activity")).toBeTruthy();
    expect(live.container.querySelector("[data-codemode-call]")).toBeNull();
    live.unmount();

    const settled = render(
      <>
        <ChatCodeModeEvents events={codeModeEventsFromActivity(undefined)} />
        <ChatToolCallRow tool={settledScript()} />
      </>,
    );
    // Once the result commits the strip is gone and the row's tree lists the calls.
    expect(screen.queryByLabelText("Code Mode activity")).toBeNull();
    expect(settled.container.querySelectorAll("[data-codemode-call]")).toHaveLength(3);
  });
});

describe("ChatMessageList tool rows", () => {
  const readTool = tool({
    name: "read",
    rowState: "ok",
    input: JSON.stringify({ path: "note.txt" }),
    output: "temp-only-marker",
  });

  it("draws the source row only for a call the view has, and passes the session's tools on", () => {
    const { container } = render(
      // Verbose is the mode that shows the whole transcript. `detailed` folds a settled
      // turn's process range behind a closed disclosure, which is correct product behaviour
      // but not what this row's own wiring test is about.
      <ChatMessageList
        mode="verbose"
        entries={[
          { id: "u", kind: "pi.user", text: "read it" },
          { id: "a", kind: "pi.assistant", text: "saw the note", tools: [readTool] },
          { id: "b", kind: "pi.assistant", text: "no call here" },
        ]}
      />,
    );

    expect(container.querySelectorAll("[data-tool]")).toHaveLength(1);
    expect(container.querySelector(`.${listStyles.toolRow}`)).not.toBeNull();
    expect(screen.getByRole("button", { name: /Read File/ })).toBeTruthy();
    expect(screen.getByText("saw the note")).toBeTruthy();
    expect(screen.getByText("no call here")).toBeTruthy();
  });

  it("routes a bash call to the shell row and keeps the tool name on its root", () => {
    const { container } = render(
      <ChatMessageList
        mode="verbose"
        entries={[
          {
            id: "a",
            kind: "pi.assistant",
            text: "",
            tools: [tool({ name: "bash", input: JSON.stringify({ command: "echo hi" }) })],
          },
        ]}
      />,
    );

    expect(container.querySelector("[data-tool-state='running']")).not.toBeNull();
    expect(container.querySelector("[data-variant='bash']")).not.toBeNull();
    expect(container.querySelector("[data-tool-summary]")?.textContent).toBe("echo hi");
  });

  it("uses the whole transcript for a todo row's earlier baseline", () => {
    const previous = tool({
      id: "prev",
      name: "todo_write",
      rowState: "ok",
      input: JSON.stringify({ todos: [{ content: "a", status: "pending" }] }),
    });
    const current = tool({
      id: "now",
      name: "todo_write",
      rowState: "ok",
      input: JSON.stringify({ todos: [{ content: "a", status: "completed" }] }),
    });

    const { container } = render(
      <ChatMessageList
        mode="verbose"
        entries={[
          { id: "a", kind: "pi.assistant", text: "", tools: [previous] },
          { id: "b", kind: "pi.assistant", text: "", tools: [current] },
        ]}
      />,
    );

    const triggers = screen.getAllByRole("button", { name: /Todo/ });
    fireEvent.click(triggers[1] as HTMLElement);
    expect(container.textContent).toContain("Compared with the previous write");
  });
});

/**
 * The row's own half of the five-state rule. The derivation lives on the host
 * (`@durable-agents/host-session-view`, pinned by `apps/backend/src/view.test.ts`: a blocked, aborted
 * or permission-refused result is `stopped`, an ordinary failure `error`, a commit `ok`, a
 * result-less commit `running`, and a call inside the live partial `preparing`). What the row
 * owns is carrying that value through unchanged, which is what these cases pin.
 */
describe("the row carries the host's five states verbatim", () => {
  const states = ["preparing", "running", "ok", "error", "stopped"] as const;

  for (const rowState of states) {
    it(`renders data-tool-state="${rowState}" and the tone the table gives it`, () => {
      const { container } = render(
        <ChatToolCallRow
          tool={tool({ name: "read", rowState, input: JSON.stringify({ path: "a.txt" }) })}
        />,
      );

      const root = container.querySelector(`[data-tool-state='${rowState}']`);
      expect(root).not.toBeNull();
      // The tone comes from `statusFor`, not from the state's spelling.
      const tone =
        rowState === "ok"
          ? "success"
          : rowState === "error"
            ? "error"
            : rowState === "stopped"
              ? "neutral"
              : "pending";
      expect(container.querySelector(`[data-state='${tone}']`)).not.toBeNull();
    });
  }
});

/**
 * The regression a hand-built fixture cannot see: pi-durable's committed `read` carries the
 * file text on `output` and only `{ truncation }` on `details`, so a row that preferred
 * `details` would render the truncation record instead of the file.
 */
describe("a committed read in pi-durable's real shape", () => {
  it("shows the file's text, and folds it, instead of the truncation record", async () => {
    const text = Array.from({ length: 40 }, (_, index) => `L${index + 1}PAD`).join("\n");
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "src/long.ts" }),
          output: text,
          details: { truncation: { truncated: true, totalLines: 400 } },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));

    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());
    const block = container.querySelector("[data-da-code-block]")?.textContent ?? "";
    expect(block).toContain("L1");
    expect(block).toContain("L40");
    // The record is not the file.
    expect(container.textContent).not.toContain("truncation");
    // And the truncation flag reaches the card's window label.
    expect(container.textContent).toContain("Showing the first 40 lines.");
  });

  it("carries details.totalLines into the card's window note", async () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "src/a.ts" }),
          output: "L1\nL2",
          details: { truncation: { truncated: true }, totalLines: 400 },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));
    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());

    // The host's envelope reaches the card: the note measures the window against the file.
    expect(container.textContent).toContain("Showing 2 of 400 lines.");
  });

  it("drops a details.totalLines that is not a line count", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "src/a.ts" }),
          output: "L1\nL2",
          details: { truncation: { truncated: true }, totalLines: "400" },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));

    // A malformed total is not repaired into a note: the truncation wording stays.
    expect(container.textContent).toContain("Showing the first 2 lines.");
    expect(container.textContent).not.toContain("Showing 2 of 400 lines.");
  });

  it("states an image result instead of drawing a file body, and keeps a text read's body", async () => {
    // An image read's committed details are the host's
    // `{ image: { mimeType, bytes, width?, height? } }` fact; the result has no text and the
    // session projection keeps text blocks only, so without the placeholder the row would draw
    // an empty body.
    const image = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "shots/pixel.png" }),
          details: { image: { mimeType: "image/png", bytes: 68, width: 240, height: 120 } },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));

    expect(image.container.textContent).toContain(
      "image/png · 240x120px · 68 bytes · not downscaled",
    );
    expect(image.container.textContent).toContain("Image result — preview not shown");
    // No file body is invented from the details record, and no detail key leaks as text.
    expect(image.container.querySelector("[data-da-code-block]")).toBeNull();
    expect(image.container.textContent).not.toContain("mimeType");
    image.unmount();

    // A malformed dimension is dropped, not repaired: the row states only the facts it has.
    const unsized = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "shots/pixel.png" }),
          details: { image: { mimeType: "image/png", bytes: 68, width: 0 } },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));
    expect(unsized.container.textContent).toContain("image/png · 68 bytes · not downscaled");
    expect(unsized.container.textContent).not.toMatch(/0x\d+px|\d+x0px/);
    unsized.unmount();

    // A text read is unchanged: its file body still draws.
    const text = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "notes.txt" }),
          output: "L1\nL2",
          details: {},
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));
    await waitFor(() =>
      expect(text.container.querySelector("[data-da-code-block]")).not.toBeNull(),
    );
    expect(text.container.textContent).toContain("L1");
    expect(text.container.textContent).not.toContain("Image result");
  });

  it("highlights the read it was given, from the path on the call's arguments", async () => {
    // The regression a bare truncation boolean caused: without the path the card has no
    // language, so the same text paints unhighlighted. A `.ts` read takes the facade's
    // token markup; a `.txt` read stays plain escaped text.
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "src/a.ts" }),
          output: "const answer: number = 42",
          details: {},
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));

    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());
    await waitFor(() =>
      expect(container.querySelector("[data-da-code-block]")?.innerHTML).toMatch(/--shiki-/),
    );
  });

  it("leaves a language it does not know as plain escaped text", async () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "notes.txt" }),
          output: "const answer: number = 42",
          details: {},
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));

    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());
    expect(container.querySelector("[data-da-code-block]")?.innerHTML).not.toMatch(/--shiki-/);
    expect(container.querySelector("[data-da-code-block]")?.textContent).toContain(
      "const answer: number = 42",
    );
  });

  it("draws the committed structured window, not its model-facing envelope", async () => {
    // After D-QW2-5 the host commits the window as `details.lines` and sends the rendered
    // `<path>/<type>/<content>` envelope to the model; the card derives from the rows, so the
    // envelope's frame and footer never become the file body and its rows are not re-numbered.
    const envelope = [
      "<path>src/long.ts</path>",
      "<type>file</type>",
      "<content>",
      "120: const a = 1",
      "121: const b = 2",
      "",
      "(Showing lines 120-121 of 400. Use offset=122 to continue.)",
      "</content>",
    ].join("\n");
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "src/long.ts", offset: 120 }),
          output: envelope,
          details: {
            truncation: { truncated: true },
            totalLines: 400,
            lines: [
              { number: 120, text: "const a = 1" },
              { number: 121, text: "const b = 2" },
            ],
          },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));
    await waitFor(() => expect(container.querySelector("[data-da-code-block]")).not.toBeNull());

    const block = container.querySelector("[data-da-code-block]")?.textContent ?? "";
    expect(block).toContain("const a = 1");
    expect(block).toContain("const b = 2");
    expect(block).not.toContain("<path>");
    expect(block).not.toContain("Showing lines 120-121");
    // The gutter continues the file from the first row's absolute number.
    const numbers = [...container.querySelectorAll("[data-line]")].map((line) =>
      line.getAttribute("data-line"),
    );
    expect(numbers).toEqual(["120", "121"]);
    expect(container.textContent).toContain("Showing 2 of 400 lines.");
  });
});

/**
 * A file change's two halves are the same change: the committed or pending unified diff
 * already names the file and every changed line, so the expanded body is the diff alone
 * rather than the same change pretty-printed as `In` JSON under an `Out` title.
 */
describe("a file-change row's diff body", () => {
  const EDIT_ARGS = JSON.stringify({
    path: "src/a.ts",
    edits: [{ oldText: "old", newText: "new" }],
  });

  it("draws the committed edit diff alone, with no In or Out sections", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "edit",
          rowState: "ok",
          input: EDIT_ARGS,
          output: "Edited src/a.ts",
          details: { diff: "--- a/src/a.ts\n+++ b/src/a.ts\n-old\n+new" },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit File/ }));

    expect(container.querySelector("[data-diff-block]")).not.toBeNull();
    expect(screen.queryByText("In")).toBeNull();
    expect(screen.queryByText("Out")).toBeNull();
    // The arguments' own JSON is not restated beside the diff.
    expect(container.textContent).not.toContain("oldText");
  });

  it("draws a committed write diff alone, with no In or Out sections", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "write",
          rowState: "ok",
          input: JSON.stringify({ path: "src/new.ts", content: "export const a = 1;" }),
          output: "Wrote src/new.ts",
          details: { diff: "--- a/src/new.ts\n+++ b/src/new.ts\n+export const a = 1;" },
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Write File/ }));

    expect(container.querySelector("[data-diff-block]")).not.toBeNull();
    expect(screen.queryByText("In")).toBeNull();
    expect(screen.queryByText("Out")).toBeNull();
    expect(container.textContent).not.toContain('"content"');
  });

  it("draws the pending argument diff alone before the result lands", () => {
    const { container } = render(
      <ChatToolCallRow tool={tool({ name: "edit_file", rowState: "running", input: EDIT_ARGS })} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit File/ }));

    expect(container.querySelector("[data-diff-block]")).not.toBeNull();
    expect(screen.queryByText("In")).toBeNull();
    expect(screen.queryByText("Out")).toBeNull();
  });

  it("keeps the In/Out vocabulary when the call produced no diff", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "edit",
          rowState: "error",
          input: EDIT_ARGS,
          output: "Could not find the exact text in src/a.ts.",
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Edit File/ }));

    expect(container.textContent).toContain("In");
    expect(container.textContent).toContain("Out");
    expect(container.textContent).toContain("Could not find the exact text in src/a.ts.");
    expect(container.textContent).toContain("oldText");
  });
});

/**
 * The todo row's body is the checklist, not the `[x]`/`[~]`/`[ ]` line vocabulary the
 * generic details card used: the same marks and words as the composer's To-do's panel,
 * and no restated argument JSON under an `Out` title.
 */
describe("the todo row's card body", () => {
  const TODOS = [
    { content: "Read the reference", status: "completed" as const },
    { content: "Port the checklist", status: "in_progress" as const },
    { content: "Run the gates", status: "pending" as const },
  ];

  it("draws the checklist as the whole body, with no In or Out sections", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({ name: "todo_write", rowState: "ok", input: JSON.stringify({ todos: TODOS }) })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Todo/ }));

    expect(container.querySelectorAll("[data-todo-item]")).toHaveLength(TODOS.length);
    expect(screen.getByRole("img", { name: "Completed" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();
    expect(screen.queryByText("In")).toBeNull();
    expect(screen.queryByText("Out")).toBeNull();
    // The arguments' own JSON is not restated beside the checklist.
    expect(container.textContent).not.toContain('"todos"');
  });

  it("keeps the In/Out body when a failed call has no card", () => {
    // An invalid list is an error result, so the failure sentence must stay visible.
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "todo_write",
          rowState: "error",
          input: JSON.stringify({ todos: TODOS }),
          output: "invalid todo: `content` must be a non-empty string; the list was not updated",
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Todo/ }));

    expect(container.textContent).toContain("In");
    expect(container.textContent).toContain("Out");
    expect(container.textContent).toContain("invalid todo");
  });
});

/**
 * W7's transcript half. The host's `exit_plan_mode` carries its plan on the call's
 * `{ plan }` argument and the reader's decision on the committed
 * `{ id, status: "approved" | "rejected", feedback? }` details, so the row's expanded body
 * is the reference's plan card. The reference mounts that card *as* the transcript row
 * (`chat-message-list.tsx:394-395` routes the name away from its tool row); this repo's
 * row is the surface that carries the call, so the card rides the row's disclosure and the
 * row keeps its generic shape — no new label, icon or summary of its own.
 */
describe("the proposed-plan row", () => {
  it("draws the plan card for the retired propose_plan name too", () => {
    const legacy = tool({
      name: "propose_plan",
      rowState: "ok",
      input: JSON.stringify({ plan: "# Plan\n\nScope: legacy row." }),
      details: { id: "pln-old", status: "approved" },
    });
    const { container } = render(<ChatToolCallRow tool={legacy} />);
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));
    expect(container.querySelector("[data-plan-card]")).not.toBeNull();
  });

  const PLAN = [
    "Scope: only the plan row.",
    "Verification: cd apps/web && pnpm exec vp test app/features/ai/ui.",
    "Exclusions: no rail work.",
  ].join("\n");

  function planTool(overrides: Partial<ToolCallView> = {}): ToolCallView {
    return tool({
      name: "exit_plan_mode",
      rowState: "running",
      input: JSON.stringify({ plan: PLAN }),
      ...overrides,
    });
  }

  it("draws the recorded proposal in its expanded body when approved", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={planTool({
          rowState: "ok",
          output: "The reader approved the plan. Continue with it.",
          details: { id: "pln-1", status: "approved" },
        })}
      />,
    );

    // The row keeps its generic identity; nothing about it is renamed for the card.
    expect(container.querySelector("[data-tool='exit_plan_mode']")).not.toBeNull();
    expect(container.querySelector("[data-variant='others']")).not.toBeNull();
    // A collapsed row mounts no body, so the card is the expanded body's content.
    expect(container.querySelector("[data-plan-card]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));

    expect(container.querySelector("[data-plan-card]")).not.toBeNull();
    expect(screen.getByText("Proposed plan")).toBeDefined();
    expect(screen.getByText("Approved for this run")).toBeDefined();
    expect(screen.getByText("Recorded proposal")).toBeDefined();
    // Full markdown survives, including prose between labelled sections.
    expect(container.querySelector("[data-plan-body]")?.textContent).toContain(
      "Scope: only the plan row.",
    );
    expect(container.querySelector("[data-plan-body]")?.textContent).toContain(
      "Exclusions: no rail work.",
    );
    // The card replaces the In/Out vocabulary for this call.
    expect(container.textContent).not.toContain("The reader approved the plan.");
  });

  it("states a pending proposal without inventing a decision", () => {
    const { container } = render(<ChatToolCallRow tool={planTool()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));

    expect(container.querySelector("[data-plan-decision='pending']")).not.toBeNull();
    expect(screen.getByText("Approve or deny this plan from the composer.")).toBeDefined();
    expect(screen.queryByText("Approved for this run")).toBeNull();
    // The row is still running; the mark says so and the card does not guess.
    expect(container.querySelector("[data-tool-state='running']")).not.toBeNull();
  });

  it("states a rejected proposal with the reader's recorded feedback", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={planTool({
          rowState: "ok",
          output: "The reader rejected the plan. Too broad.",
          details: { id: "pln-1", status: "rejected", feedback: "Too broad." },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));

    expect(container.querySelector("[data-plan-decision='rejected']")).not.toBeNull();
    expect(screen.getByText("Too broad.")).toBeDefined();
    expect(screen.queryByText("Approved for this run")).toBeNull();
  });

  it("keeps the plan card on a failed rejection carrying the reader's words", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={planTool({
          rowState: "error",
          output: "The reader rejected the plan. Too broad.",
          details: { id: "pln-1", status: "rejected", feedback: "Too broad." },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));

    // The row keeps the host's failure state; the card is still the expanded body,
    // with the reader's recorded words instead of the In/Out vocabulary.
    expect(container.querySelector("[data-tool-state='error']")).not.toBeNull();
    expect(container.querySelector("[data-plan-card]")).not.toBeNull();
    expect(container.querySelector("[data-plan-decision='rejected']")).not.toBeNull();
    expect(screen.getByText("Too broad.")).toBeDefined();
    // The full plan remains available, not a lossy extraction of three sections.
    expect(container.querySelector("[data-plan-body]")?.textContent).toContain("Verification:");
  });

  it("falls back to the raw In/Out text when the plan argument is missing or malformed", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={planTool({
          rowState: "ok",
          input: "{}",
          output: "The reader approved the plan. Continue with it.",
          details: { id: "pln-1", status: "approved" },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Plan/ }));

    // A call without the plan document is not a proposal card, even with a readable result.
    expect(container.querySelector("[data-plan-card]")).toBeNull();
    expect(container.textContent).toContain("In");
    expect(container.textContent).toContain("Out");
  });

  it("renders a wait_agent receipt card from the committed details", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "wait_agent",
          rowState: "ok",
          input: '{"agent_id":"research"}',
          details: {
            id: "session-child",
            label: "research",
            status: "settled",
            timedOut: false,
            stopReason: "completed",
            output: "found the bug",
          },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Wait for Agent/ }));

    expect(container.querySelector("[data-tool-details]")).not.toBeNull();
    expect(container.textContent).toContain("settled");
    expect(container.textContent).toContain("research");
    expect(container.textContent).toContain("found the bug");
  });

  it("keeps a legacy text-only wait result readable without argument JSON", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "wait_agent",
          rowState: "ok",
          input: '{"agent_id":"research"}',
          output: "Background subagent session-child finished and will do no further work.",
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Wait for Agent/ }));

    expect(container.querySelector("[data-tool-activity='wait']")).not.toBeNull();
    expect(container.textContent).toContain("Background subagent session-child finished");
    expect(container.textContent).not.toContain('"agent_id"');
  });

  it("leaves a control row's own details card untouched", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "job_list",
          rowState: "ok",
          input: "{}",
          details: { jobs: [{ id: "shell-3", status: "running", label: "build" }] },
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Jobs/ }));

    expect(container.querySelector("[data-tool-details]")).not.toBeNull();
    expect(container.querySelector("[data-plan-card]")).toBeNull();
    expect(container.textContent).toContain("shell-3");
  });
});

describe("the record cards replace raw JSON for every remaining tool", () => {
  type Case = {
    readonly name: string;
    readonly label: RegExp;
    readonly input: unknown;
    readonly details?: NonNullable<ToolCallView["details"]>;
    readonly output?: string;
    readonly text: string;
    readonly json: RegExp;
  };
  const CASES: readonly Case[] = [
    {
      name: "working_directory",
      label: /Working Directory/,
      input: { cd: "packages" },
      details: { cwd: "/workspace/packages" },
      text: "/workspace/packages",
      json: /"cwd":/,
    },
    {
      name: "schedule_list",
      label: /Schedules/,
      input: {},
      details: {
        tasks: [
          {
            id: "task-1",
            title: "Stretch",
            status: "active",
            target: "session",
            nextScheduledAt: "2026-11-10T08:00:00.000Z",
          },
        ],
        total: 1,
        truncated: false,
      },
      text: "Scheduled tasks",
      json: /"tasks":/,
    },
    {
      name: "present",
      label: /Deliverables/,
      input: { files: [{ path: "reports/audit.md", description: "The audit" }] },
      details: { files: [{ path: "reports/audit.md", description: "The audit" }], summary: "" },
      text: "audit.md",
      json: /"files":/,
    },
    {
      name: "web_fetch",
      label: /Web Fetch/,
      input: { url: "https://example.com" },
      details: { kind: "fetched", url: "https://example.com", statusCode: 200, truncated: false },
      output: "Fetched https://example.com (HTTP 200)\n\n# Title\n\nBody.",
      text: "HTTP 200",
      json: /"statusCode":/,
    },
    {
      name: "skill_manage",
      label: /Skills/,
      input: { operations: [{ action: "create", name: "audit" }] },
      details: {
        skills: ["audit"],
        operations: [
          { action: "create", name: "audit", path: "/skills/audit/SKILL.md", source: "project" },
        ],
      },
      text: "/skills/audit/SKILL.md",
      json: /"operations":/,
    },
    {
      name: "read_tool_output",
      label: /Read Tool Output/,
      input: { artifactId: "4f3a1c9b7e0d2a55" },
      details: {
        content: "not ok 1 - first",
        startBytes: 0,
        endBytes: 16,
        totalBytes: 16,
        truncated: false,
      },
      text: "not ok 1 - first",
      json: /"startBytes":/,
    },
    {
      name: "reload_host",
      label: /Reload Host/,
      input: {},
      output: "Typecheck passed. The host reloads after this tool round commits.",
      text: "Validated",
      json: /"cwd":/,
    },
    {
      name: "get_goal",
      label: /Goal/,
      input: {},
      details: {
        goal: {
          id: "goal-1",
          revision: 1,
          objective: "Ship the rows",
          phase: "active",
          roundsStarted: 0,
          maxGoalRounds: 5,
          blockedReason: null,
          gate: null,
        },
        activation: "armed",
      },
      text: "Ship the rows",
      json: /"objective":/,
    },
  ];

  it.each(CASES)("draws $name as a card, not raw JSON", (fixture) => {
    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: fixture.name,
          rowState: "ok",
          input: JSON.stringify(fixture.input),
          ...(fixture.output === undefined ? {} : { output: fixture.output }),
          ...(fixture.details === undefined ? {} : { details: fixture.details }),
        })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: fixture.label }));

    expect(container.querySelector("[data-tool-details]")).not.toBeNull();
    expect(container.textContent).toContain(fixture.text);
    expect(container.textContent).not.toMatch(fixture.json);
  });
});

describe("the generic row's running shimmer", () => {
  it("wraps a preparing or running row's line and settles without a decoration", () => {
    for (const rowState of ["preparing", "running"] as const) {
      const { container, unmount } = render(
        <ChatToolCallRow
          tool={tool({ name: "read", rowState, input: JSON.stringify({ path: "note.txt" }) })}
        />,
      );
      const shimmer = container.querySelector("[data-shimmer]");
      expect(shimmer, rowState).not.toBeNull();
      const real = shimmer?.firstElementChild;
      expect(real?.getAttribute("aria-hidden"), rowState).toBeNull();
      expect(real?.querySelector("[data-tool-path]")?.textContent, rowState).toBe("note.txt");
      unmount();
    }

    const { container } = render(
      <ChatToolCallRow
        tool={tool({
          name: "read",
          rowState: "ok",
          input: JSON.stringify({ path: "note.txt" }),
          output: "ok",
        })}
      />,
    );
    expect(container.querySelector("[data-shimmer]")).toBeNull();
    expect(container.querySelector("[data-tool-path]")?.textContent).toBe("note.txt");
  });
});
