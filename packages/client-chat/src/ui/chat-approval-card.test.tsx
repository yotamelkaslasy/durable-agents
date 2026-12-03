import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ApprovalRequestView } from "@durable-agents/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { ChatApprovalCard } from "./chat-approval-card.tsx";

const approval: ApprovalRequestView = {
  id: "apv-1",
  toolName: "bash",
  callId: "call-1",
  summary: "Run: pnpm test",
  createdAt: 1_760_000_000_000,
};

describe("ChatApprovalCard", () => {
  it("states the one request's heading, the host's tool name and summary, and the key hint", () => {
    render(<ChatApprovalCard approval={approval} onApprove={vi.fn()} onDeny={vi.fn()} />);

    expect(screen.getByText("Needs approval")).toBeTruthy();
    expect(screen.getByText("bash")).toBeTruthy();
    expect(screen.getByText("Run: pnpm test")).toBeTruthy();
    expect(screen.getByText(/approves/).textContent).toContain("denies");
    // The single-request wire has no batch language and no Approve-all affordance.
    expect(screen.queryByText(/to approve/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve all/ })).toBeNull();
  });

  it("approves the request id through the caller", async () => {
    const onApprove = vi.fn();
    render(<ChatApprovalCard approval={approval} onApprove={onApprove} onDeny={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    expect(onApprove).toHaveBeenCalledWith("apv-1");
  });

  it("denies the request id through the caller", () => {
    const onDeny = vi.fn();
    render(<ChatApprovalCard approval={approval} onApprove={vi.fn()} onDeny={onDeny} />);

    fireEvent.click(screen.getByRole("button", { name: "Deny" }));

    expect(onDeny).toHaveBeenCalledWith("apv-1");
  });

  it("answers Enter on the card itself", () => {
    const onApprove = vi.fn();
    const onDeny = vi.fn();
    render(<ChatApprovalCard approval={approval} onApprove={onApprove} onDeny={onDeny} />);
    const card = screen.getByRole("group", { name: "Pending tool approvals" });

    fireEvent.keyDown(card, { key: "Enter" });

    expect(onApprove).toHaveBeenCalledWith("apv-1");
    expect(onDeny).not.toHaveBeenCalled();
  });

  it("answers Escape on the card itself", () => {
    const onDeny = vi.fn();
    render(<ChatApprovalCard approval={approval} onApprove={vi.fn()} onDeny={onDeny} />);
    const card = screen.getByRole("group", { name: "Pending tool approvals" });

    fireEvent.keyDown(card, { key: "Escape" });

    expect(onDeny).toHaveBeenCalledWith("apv-1");
  });

  it("does not double-fire an Enter that lands on a button", () => {
    const onApprove = vi.fn();
    render(<ChatApprovalCard approval={approval} onApprove={onApprove} onDeny={vi.fn()} />);

    fireEvent.keyDown(screen.getByRole("button", { name: "Approve" }), { key: "Enter" });

    expect(onApprove).not.toHaveBeenCalled();
  });

  it("locks both actions while a decision is in flight", async () => {
    let settle: () => void = () => {};
    const onApprove = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    render(<ChatApprovalCard approval={approval} onApprove={onApprove} onDeny={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement).disabled).toBe(true);
    // The hint leaves with the keys: nothing it names can answer while locked.
    expect(screen.queryByText(/approves ·/)).toBeNull();

    await act(async () => {
      settle();
    });
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
  });

  it("keeps the actions disabled when the caller holds no handlers", () => {
    render(<ChatApprovalCard approval={approval} />);

    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Deny" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
