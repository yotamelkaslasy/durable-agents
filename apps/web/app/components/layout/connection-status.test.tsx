import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ConnectionStatusView } from "./connection-status.tsx";

describe("ConnectionStatusView", () => {
  it("keeps a connected dot that is not a retry button", () => {
    const onReconnect = vi.fn();
    render(
      <ConnectionStatusView
        phase="connected"
        collapsed={false}
        onReconnect={onReconnect}
        onReload={() => {}}
      />,
    );
    expect(screen.getByRole("status", { name: "Connected" }).getAttribute("data-connection")).toBe(
      "connected",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks for an immediate reopen from the disconnected and reconnecting rows", () => {
    const onReconnect = vi.fn();
    const view = render(
      <ConnectionStatusView
        phase="disconnected"
        collapsed={false}
        onReconnect={onReconnect}
        onReload={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Disconnected, reconnect now" }));
    view.rerender(
      <ConnectionStatusView
        phase="reconnecting"
        collapsed={false}
        onReconnect={onReconnect}
        onReload={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Reconnecting, reconnect now" }));
    expect(onReconnect).toHaveBeenCalledTimes(2);
  });

  it("hides the label when the rail is collapsed and keeps the accessible name", () => {
    render(
      <ConnectionStatusView
        phase="disconnected"
        collapsed
        onReconnect={() => {}}
        onReload={() => {}}
      />,
    );
    expect(screen.queryByText("Disconnected")).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnected, reconnect now" })).toBeTruthy();
  });

  it("offers a reload, not a reconnect, when the host refused the contract", () => {
    const onReconnect = vi.fn();
    const onReload = vi.fn();
    render(
      <ConnectionStatusView
        phase="failed"
        collapsed={false}
        onReconnect={onReconnect}
        onReload={onReload}
        failure={{ code: "contract_mismatch", message: "session v1 is not accepted" }}
      />,
    );

    const control = screen.getByRole("button", { name: "Reload to reconnect" });
    expect(control.getAttribute("data-connection")).toBe("failed");
    expect(control.getAttribute("data-connection-failure")).toBe("contract_mismatch");
    expect(control.getAttribute("title")).toBe("session v1 is not accepted");
    expect(screen.getByText("Reload to reconnect")).toBeTruthy();
    // Reconnecting is never offered: a terminal refusal is not retried.
    expect(onReconnect).not.toHaveBeenCalled();
    fireEvent.click(control);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /reconnect now/ })).toBeNull();
  });
});
