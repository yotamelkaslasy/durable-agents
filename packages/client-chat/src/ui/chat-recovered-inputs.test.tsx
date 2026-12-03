import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { ChatRecoveredInputs } from "./chat-recovered-inputs.tsx";

const page = {
  items: [{ id: "42", text: "Preview, not the original", attachmentCount: 3, source: "recovery" }],
  total: 21,
  nextCursor: "older-cursor",
};

function setup(disabled = false) {
  const onResubmit = vi.fn();
  const onLoadOlder = vi.fn();
  const onShowNewest = vi.fn();
  render(
    <ChatRecoveredInputs
      page={page}
      olderPage={false}
      busy={null}
      disabled={disabled}
      onResubmit={onResubmit}
      onLoadOlder={onLoadOlder}
      onShowNewest={onShowNewest}
    />,
  );
  return { onResubmit, onLoadOlder, onShowNewest };
}

describe("ChatRecoveredInputs", () => {
  it("server-renders a preview without browser globals", () => {
    const html = renderToString(
      <ChatRecoveredInputs
        page={page}
        olderPage={false}
        busy={null}
        disabled={false}
        onResubmit={() => {}}
        onLoadOlder={() => {}}
        onShowNewest={() => {}}
      />,
    );
    expect(html).toContain("Preview, not the original");
    expect(html.replaceAll("<!-- -->", "")).toContain("3 attachments preserved");
  });

  it("shows host preview and exact attachment count without automatically resubmitting", () => {
    const callbacks = setup();
    expect(screen.getByRole("region", { name: "Stopped during recovery" })).toBeTruthy();
    expect(screen.getByText("3 attachments preserved")).toBeTruthy();
    expect(screen.getByText("Preview, not the original")).toBeTruthy();
    expect(callbacks.onResubmit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Resubmit stopped input 42" }));
    expect(callbacks.onResubmit).toHaveBeenCalledExactlyOnceWith("42");
    fireEvent.click(screen.getByRole("button", { name: "Older stopped inputs" }));
    expect(callbacks.onLoadOlder).toHaveBeenCalledTimes(1);
  });

  it("keeps explicit controls disabled during runtime loss", () => {
    const callbacks = setup(true);
    expect(
      (screen.getByRole("button", { name: "Resubmit stopped input 42" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Older stopped inputs" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(callbacks.onResubmit).not.toHaveBeenCalled();
  });
});
