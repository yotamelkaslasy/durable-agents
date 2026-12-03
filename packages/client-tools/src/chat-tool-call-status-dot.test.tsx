import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import type { ToolOutcome, ToolRowState } from "@durable-agents/contracts";
import { statusFor, ToolCallStatusAnnouncement } from "./chat-tool-call-status-dot.js";

/**
 * The reference's own tone/label table, read as a lookup over the host's two fields
 * (`apps/web/src/features/ai/utils/tool-call-part.ts:263-303`). The page derives none of it:
 * `rowState` and `outcome` are host facts, and these are the reference's exact words.
 *
 * The visible mark is not part of this contract any more: the user chose DSH's glyph-only row
 * (parity page §8.2), so the announcement is the only channel that states the run state.
 */
describe("statusFor", () => {
  const cases: ReadonlyArray<[ToolRowState, ToolOutcome | undefined, string, string]> = [
    ["preparing", undefined, "Streaming args", "pending"],
    ["running", undefined, "Running", "pending"],
    ["ok", undefined, "Done", "success"],
    ["error", undefined, "Failed", "error"],
    ["stopped", undefined, "Stopped", "neutral"],
    ["stopped", "cancelled", "Stopped", "neutral"],
    ["stopped", "denied", "Denied", "neutral"],
    ["error", "denied", "Denied", "neutral"],
    ["error", "cancelled", "Stopped", "neutral"],
  ];

  for (const [rowState, outcome, label, tone] of cases) {
    it(`maps ${rowState}${outcome === undefined ? "" : ` (${outcome})`} to ${label}/${tone}`, () => {
      expect(statusFor(rowState, outcome)).toEqual({ label, tone });
    });
  }

  it("keeps a reader's Stop and a denial off the error tone, and a real failure on it", () => {
    // A red row for a Stop the reader asked for is a lie about the engine; the reference keeps
    // both of these at the neutral tone and gives each its own word. (`Denied` is reachable:
    // the permission gate's refusal carries the `permission_denied` details code, which the
    // host's view maps to `outcome: "denied"` — the mapping is what these cases pin.)
    expect(statusFor("stopped").tone).toBe("neutral");
    expect(statusFor("error", "cancelled").tone).toBe("neutral");
    expect(statusFor("error", "denied").tone).toBe("neutral");
    expect(statusFor("error").tone).toBe("error");
  });
});

describe("ToolCallStatusAnnouncement", () => {
  it("carries the failure label in a polite status region that is not a control", () => {
    render(<ToolCallStatusAnnouncement status={{ label: "Failed", tone: "error" }} />);

    const region = screen.getByRole("status");
    expect(region.textContent).toBe("Tool failed: Failed");
    expect(region.getAttribute("tabindex")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names a running row for a screen reader, and stays quiet once the call is done", () => {
    const { rerender } = render(
      <ToolCallStatusAnnouncement status={{ label: "Running", tone: "pending" }} />,
    );
    expect(screen.getByRole("status").textContent).toBe("Tool running");

    rerender(<ToolCallStatusAnnouncement status={{ label: "Done", tone: "success" }} />);
    expect(screen.getByRole("status").textContent).toBe("");
  });
});
