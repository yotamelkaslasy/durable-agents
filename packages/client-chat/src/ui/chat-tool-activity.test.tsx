import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { ChatToolCallRow } from "./chat-tool-call-row.tsx";
import type { ToolCallView } from "@durable-agents/contracts";

function open(
  tool: Omit<ToolCallView, "input"> & { input: Record<string, unknown> },
  label: string,
) {
  const rendered = render(
    <ChatToolCallRow tool={{ ...tool, input: JSON.stringify(tool.input) }} />,
  );
  fireEvent.click(screen.getByRole("button", { name: new RegExp(label) }));
  return rendered;
}

describe("specialized transcript tool details", () => {
  it("renders questions and chosen options without an argument envelope", () => {
    const { container } = open(
      {
        id: "q",
        name: "ask_user_question",
        rowState: "ok",
        input: {
          questions: [
            {
              id: "surface",
              header: "Schedule surface",
              question: "Where should schedules live?",
              detail: "Creation stays in tools.",
              options: [
                { label: "Popover", description: "Beside Jobs" },
                { label: "Settings", description: "A separate page" },
              ],
            },
          ],
        },
        details: { answers: [{ id: "surface", selected: ["Popover"] }] },
      },
      "Question",
    );
    expect(screen.getByText("Where should schedules live?")).toBeTruthy();
    expect(screen.getByText("Creation stays in tools.")).toBeTruthy();
    expect(screen.getByText("Beside Jobs")).toBeTruthy();
    expect(screen.getByText("A separate page")).toBeTruthy();
    expect(container.textContent).not.toContain('"questions"');
  });

  it("renders memory writes as changes and measured usage", () => {
    const { container } = open(
      {
        id: "m",
        name: "memory",
        rowState: "ok",
        input: {
          store: "agent-notes",
          operations: [{ kind: "add", entry: "Keep the single owner." }],
        },
        details: { usedChars: 22, capChars: 2200, operationsApplied: 1, entries: [] },
      },
      "Memory",
    );
    expect(screen.getByText("Keep the single owner.")).toBeTruthy();
    expect(screen.getByRole("meter")).toBeTruthy();
    expect(container.textContent).not.toContain('"operations"');
  });

  it("renders messages with recipient and receipt instead of JSON", () => {
    const { container } = open(
      {
        id: "s",
        name: "send_message",
        rowState: "ok",
        input: { agent_id: "reviewer", message: "Review the card." },
        details: { delivery: "admitted", messageId: "42" },
      },
      "Send Message",
    );
    expect(screen.getByText("Review the card.")).toBeTruthy();
    expect(screen.getByText("Sent")).toBeTruthy();
    expect(container.textContent).not.toContain('"agent_id"');
  });

  it("uses recorded subtool results even when the script printed nothing", () => {
    const { container } = render(
      <ChatToolCallRow
        tool={{
          id: "code",
          name: "codemode",
          rowState: "ok",
          input: JSON.stringify({ code: "await tools.read({path:'a.ts'})" }),
          output: "",
          details: {
            calls: [
              {
                id: 1,
                name: "read",
                args: JSON.stringify({ path: "a.ts" }),
                status: "ok",
                output: "model-facing envelope",
                details: {
                  totalLines: 1,
                  lines: [{ number: 1, text: "const actualResult = true;" }],
                },
              },
              {
                id: 2,
                name: "glob_files",
                args: JSON.stringify({ pattern: "*.ts" }),
                status: "ok",
                output: "",
                details: { paths: ["a.ts"], total: 1, truncated: false },
              },
              {
                id: 3,
                name: "memory",
                args: JSON.stringify({ store: "agent-notes" }),
                status: "ok",
                output: "",
                details: {
                  usedChars: 5,
                  capChars: 2200,
                  operationsApplied: 0,
                  entries: ["A remembered fact"],
                },
              },
            ],
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Read File/ }));
    fireEvent.click(screen.getByRole("button", { name: /Find Files/ }));
    fireEvent.click(screen.getByRole("button", { name: /Memory/ }));
    expect(container.textContent).toContain("const actualResult = true;");
    expect(container.textContent).toContain("A remembered fact");
    expect(container.textContent).not.toContain("Result not recorded");
    expect(container.textContent).not.toContain("model-facing envelope");
  });

  it("renders job output in the terminal surface", () => {
    const { container } = open(
      {
        id: "j",
        name: "job_output",
        rowState: "ok",
        input: { id: "job-1" },
        details: {
          id: "job-1",
          label: "Run focused tests",
          status: "completed",
          kind: "bash",
          text: "2 passed\n0 failed",
          result: "Command exited with code 0",
          detail: "Command exited with code 0",
          lossy: false,
          offset: 0,
          startedAt: 1,
          durationMs: 300,
        },
      },
      "Job Output",
    );
    expect(screen.getByText("Run focused tests")).toBeTruthy();
    expect(screen.getByText("Command exited with code 0")).toBeTruthy();
    expect(container.querySelector("pre")?.textContent).toContain("0 failed");
    expect(container.textContent).not.toContain('"id"');
  });
});
