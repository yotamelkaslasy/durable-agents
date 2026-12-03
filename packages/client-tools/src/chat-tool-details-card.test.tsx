import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ChatToolDetailsCard } from "./chat-tool-details-card.js";
import { todoDetailCard } from "./tool-row-details.js";
import { todoRowModel } from "./tool-row-kinds.js";

const ITEMS = [
  { content: "Read the reference", status: "completed" as const },
  { content: "Port the checklist", status: "in_progress" as const },
  { content: "Run the gates", status: "pending" as const },
];

function todoCard() {
  const model = todoRowModel({ todos: ITEMS }, undefined);
  if (model === null) throw new Error("the fixture must decode as a todo list");
  return todoDetailCard(model);
}

describe("the todo details card", () => {
  it("draws the list as a checklist with one state mark per item", () => {
    const { container } = render(<ChatToolDetailsCard model={todoCard()} />);

    expect(container.querySelectorAll("[data-todo-item]")).toHaveLength(ITEMS.length);
    expect(container.textContent).toContain("Read the reference");
    expect(container.textContent).toContain("Port the checklist");
    expect(container.textContent).toContain("Run the gates");
    expect(screen.getByRole("img", { name: "Completed" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "In progress" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Pending" })).toBeTruthy();
    // The card's own title and baseline note still frame the checklist.
    expect(container.textContent).toContain("1/3 done");
    expect(container.textContent).toContain("No earlier plan in this transcript");
  });

  it("keeps the plain-word markers out of the list", () => {
    const { container } = render(<ChatToolDetailsCard model={todoCard()} />);
    expect(container.textContent).not.toContain("[x]");
    expect(container.textContent).not.toContain("[~]");
    expect(container.textContent).not.toContain("[ ]");
  });

  it("states an emptied list instead of drawing an empty checklist", () => {
    const model = todoRowModel({ todos: [] }, undefined);
    if (model === null) throw new Error("an empty list is a decoded list");
    const { container } = render(<ChatToolDetailsCard model={todoDetailCard(model)} />);

    expect(container.textContent).toContain("No todos.");
    expect(container.querySelector("[data-todo-list]")).toBeNull();
  });
});

describe("the entity list and long body", () => {
  it("draws one labelled block per entity", () => {
    const { container } = render(
      <ChatToolDetailsCard
        model={{
          title: "Deliverables",
          subtitle: "2 files declared",
          badge: { label: "Delivered", tone: "success" },
          fields: [],
          items: [
            {
              title: "audit.md",
              subtitle: "reports/audit.md",
              fields: [{ label: "About", value: "The audit" }],
            },
            { title: "report.html", fields: [], note: "Opens in the browser" },
          ],
        }}
      />,
    );

    expect(container.querySelectorAll("[data-tool-detail-item]")).toHaveLength(2);
    expect(screen.getByText("audit.md")).toBeTruthy();
    expect(screen.getByText("reports/audit.md")).toBeTruthy();
    expect(screen.getByText("The audit")).toBeTruthy();
    expect(screen.getByText("Opens in the browser")).toBeTruthy();
  });

  it("renders a text body without JSON chrome and a Markdown body as prose", () => {
    const text = render(
      <ChatToolDetailsCard
        model={{
          title: "Tool output",
          fields: [{ label: "Artifact", value: "4f3a1c9b7e0d2a55", code: true }],
          body: { kind: "text", text: "line one\nline two" },
        }}
      />,
    );
    const pre = text.container.querySelector("[data-tool-detail-text]");
    expect(pre?.textContent).toBe("line one\nline two");
    expect(text.container.querySelector("[data-tool-details]")?.className).toContain("card");

    const markdown = render(
      <ChatToolDetailsCard
        model={{
          title: "Fetched page",
          fields: [],
          body: { kind: "markdown", text: "# Title\n\nBody." },
        }}
      />,
    );
    expect(markdown.container.querySelector("[data-tool-detail-markdown]")).not.toBeNull();
    expect(markdown.container.textContent).toContain("Title");
    expect(markdown.container.textContent).toContain("Body.");
  });
});
