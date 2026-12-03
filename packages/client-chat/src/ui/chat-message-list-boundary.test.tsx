import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

// One reply's markdown renderer throws; every other reply keeps the real renderer. The
// mock is hoisted above the list's import, so this is the component the list mounts.
vi.mock("./chat-markdown.tsx", async () => {
  const actual = await vi.importActual<typeof import("./chat-markdown.tsx")>("./chat-markdown.tsx");
  return {
    ...actual,
    ChatMarkdown: (props: { text: string }) => {
      if (props.text.includes("explode")) throw new Error("markdown exploded");
      return <actual.ChatMarkdown {...props} />;
    },
  };
});

import { ChatMessageList } from "./chat-message-list.tsx";

describe("ChatMessageList row containment", () => {
  it("contains a throwing row to its turn and keeps every other row", () => {
    render(
      <ChatMessageList
        entries={[
          { id: "u1", kind: "pi.user", text: "hello" },
          { id: "a1", kind: "pi.assistant", text: "a safe answer" },
          { id: "a2", kind: "pi.assistant", text: "explode here" },
        ]}
      />,
    );

    // The other rows in the same conversation still render.
    expect(screen.getByText("hello")).toBeTruthy();
    expect(screen.getByText("a safe answer")).toBeTruthy();
    // The failure is the row's own alert, naming the turn it belongs to.
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Turn 1 could not be displayed.");
    expect(alert.textContent).toContain("markdown exploded");
    expect(alert.getAttribute("data-chat-row-error")).toBe("1");
  });
});
