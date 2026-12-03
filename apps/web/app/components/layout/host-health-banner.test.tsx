import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import { renderToString } from "react-dom/server";
import type { HostFailure, HostHealthView, HostRecoveryResult } from "@durable-agents/contracts";

import { HostHealthBanner } from "./host-health-banner.tsx";

const generation = "8ca39b75-4ea5-435d-86f6-e847fa39a941";
const token = "8ca39b75-4ea5-435d-86f6-e847fa39a942";
const failure = {
  code: "SESSION_JOURNAL_APPEND_FAILED",
  attempts: 3,
  file: "journal",
  diagnostic: "Journal could not be written.",
} as const;
function unavailable(failureOverride: HostFailure = failure, allowed = true): HostHealthView {
  return allowed
    ? {
        kind: "unavailable",
        generation,
        failure: failureOverride,
        recoveryAllowed: true,
        recoveryToken: token,
      }
    : { kind: "unavailable", generation, failure: failureOverride, recoveryAllowed: false };
}

const accepted: HostRecoveryResult = {
  kind: "accepted",
  fromGeneration: generation,
  recoveryToken: token,
};

describe("host health banner", () => {
  it("renders a classified failure and the explicit action without browser globals during SSR", () => {
    const html = renderToString(
      <HostHealthBanner health={unavailable()} onRecover={vi.fn(async () => accepted)} />,
    );
    expect(html).toContain("Storage is unavailable");
    expect(html).toContain("Journal could not be written.");
    expect(html).toContain("Recover storage");
    expect(html).toContain("Tools may have changed files");
  });

  it("requires a keyboard-accessible explicit Recover and never fires on mount", async () => {
    const onRecover = vi.fn(async () => accepted);
    render(<HostHealthBanner health={unavailable()} onRecover={onRecover} />);
    expect(onRecover).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: "Recover storage" });
    button.focus();
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    await waitFor(() => expect(onRecover).toHaveBeenCalledTimes(1));
  });

  it("keeps recovery action absent in progress and restart-required states", () => {
    const view = render(
      <HostHealthBanner
        health={{ kind: "recovering", generation, failure, recoveryToken: token }}
        onRecover={vi.fn(async () => accepted)}
      />,
    );
    expect(screen.getByText("Recovering interrupted work…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Recover/ })).toBeNull();
    view.rerender(
      <HostHealthBanner
        health={unavailable(failure, false)}
        onRecover={vi.fn(async () => accepted)}
      />,
    );
    expect(screen.queryByRole("button", { name: /Recover/ })).toBeNull();
  });

  it("distinguishes unclean quarantine and unknown runtime failure", () => {
    const onRecover = vi.fn(async () => accepted);
    const view = render(
      <HostHealthBanner
        health={unavailable({
          code: "HOST_UNCLEAN_SHUTDOWN",
          file: "lock",
          diagnostic: "Unclean shutdown.",
        })}
        onRecover={onRecover}
      />,
    );
    expect(screen.getByRole("button", { name: "Recover interrupted work" })).toBeTruthy();
    view.rerender(
      <HostHealthBanner
        health={unavailable({
          code: "HOST_RECOVERY_OPEN_FAILED",
          phase: "open",
          field: "runtime.open",
          diagnostic: "Open failed.",
        })}
        onRecover={onRecover}
      />,
    );
    expect(screen.getByText(/Recovery could not open the backend runtime/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry recovery" })).toBeTruthy();
    view.rerender(
      <HostHealthBanner
        health={unavailable(
          { code: "HOST_RUNTIME_FAILED", field: "runtime", diagnostic: "Unknown failure." },
          false,
        )}
        onRecover={onRecover}
      />,
    );
    expect(screen.getByText(/The runtime failed for an unknown reason/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Recover/ })).toBeNull();
  });
});
