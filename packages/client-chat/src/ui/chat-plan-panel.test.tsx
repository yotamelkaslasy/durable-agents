import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { TodoItemView } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { ChatPlanPanel, planProgressLabel } from "./chat-plan-panel.tsx";

const todos: TodoItemView[] = [
  { content: "Read the reference panel", status: "completed" },
  { content: "Port the dock strip", status: "in_progress" },
  { content: "Write the note", status: "pending" },
  { content: "Run the gates", status: "pending" },
];

describe("ChatPlanPanel", () => {
  it("draws nothing for a session with no plan document", () => {
    const { container } = render(<ChatPlanPanel />);
    expect(container.firstChild).toBeNull();

    const { container: empty } = render(<ChatPlanPanel todos={[]} />);
    expect(empty.firstChild).toBeNull();
  });

  it("names the to-do list and its per-status counts, omitting zero segments", () => {
    render(<ChatPlanPanel todos={todos} defaultOpen />);

    expect(screen.getByText("To-do's")).toBeTruthy();
    expect(screen.getByText("1 completed · 1 in progress · 2 pending")).toBeTruthy();
    expect(planProgressLabel([{ content: "done", status: "completed" }])).toBe("1 completed");
    expect(planProgressLabel([{ content: "a", status: "pending" }])).toBe("1 pending");
  });

  it("starts collapsed like the reference dock strip and expands from its header", () => {
    const { container } = render(<ChatPlanPanel todos={todos} />);
    const header = screen.getByRole("button", { expanded: false });

    expect(container.querySelector("ol")).toBeNull();

    fireEvent.click(header);

    expect(screen.getByRole("button", { expanded: true })).toBeTruthy();
    expect(container.querySelectorAll("li")).toHaveLength(todos.length);
  });

  it("brings the rows with their state marks and the completed item struck", () => {
    const { container } = render(<ChatPlanPanel todos={todos} defaultOpen />);

    const rows = [...container.querySelectorAll("li")];
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual([
      "completed",
      "in_progress",
      "pending",
      "pending",
    ]);
    expect(screen.getByRole("img", { name: "Completed" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();
    expect(screen.getAllByRole("img", { name: "Pending" })).toHaveLength(2);
    expect(rows.map((row) => row.textContent)).toEqual(todos.map((todo) => todo.content));

    // The completed row keeps the sheet's muted treatment; it is not struck through.
    const sheet = readFileSync(join(import.meta.dirname, "chat-plan-panel.module.css"), "utf8");
    expect(sheet).toMatch(/\.completed\s*\{[^}]*color:\s*var\(--da-muted-foreground\)/s);
    expect(sheet).not.toContain("text-decoration: line-through");
    expect(sheet).toContain("max-height: 11.25rem");
  });
});
