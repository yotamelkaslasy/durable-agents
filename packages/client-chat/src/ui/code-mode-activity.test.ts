import { describe, expect, it } from "vite-plus/test";

import { codeModeEventsFromActivity } from "./code-mode-activity.ts";

/**
 * The host publishes live Code Mode activity as pi-durable's nested-call slots, not
 * the reference's client stream. These cases pin the adaptation: the host's facts
 * choose the row, nothing is invented, and an absent script draws nothing.
 */
describe("codeModeEventsFromActivity", () => {
  it("draws nothing for no running script", () => {
    expect(codeModeEventsFromActivity(undefined)).toEqual([]);
    expect(codeModeEventsFromActivity([])).toEqual([]);
  });

  it("draws a call for a pending or running nested call", () => {
    expect(
      codeModeEventsFromActivity([{ callId: "C1/k1", name: "read", status: "pending" }]),
    ).toEqual([{ type: "code_mode:external_call", message: "read" }]);
    expect(
      codeModeEventsFromActivity([{ callId: "C1/k2", name: "bash", status: "running" }]),
    ).toEqual([{ type: "code_mode:external_call", message: "bash" }]);
  });

  it("draws a result with the harness's measured duration", () => {
    expect(
      codeModeEventsFromActivity([
        { callId: "C1/k1", name: "read", status: "done", isError: false, durationMs: 12 },
      ]),
    ).toEqual([{ type: "code_mode:external_result", message: "read · 12 ms" }]);
    // No recorded duration: the row names the call alone, not a zero.
    expect(
      codeModeEventsFromActivity([
        { callId: "C1/k1", name: "read", status: "done", isError: false },
      ]),
    ).toEqual([{ type: "code_mode:external_result", message: "read" }]);
  });

  it("draws the harness's error, with its words when recorded", () => {
    expect(
      codeModeEventsFromActivity([
        {
          callId: "C1/k1",
          name: "edit",
          status: "done",
          isError: true,
          error: "denied by policy",
        },
      ]),
    ).toEqual([{ type: "code_mode:external_error", message: "edit: denied by policy" }]);
    expect(
      codeModeEventsFromActivity([
        { callId: "C1/k1", name: "bash", status: "done", isError: true },
      ]),
    ).toEqual([{ type: "code_mode:external_error", message: "bash" }]);
  });

  it("keeps the host's order", () => {
    expect(
      codeModeEventsFromActivity([
        { callId: "C1/k1", name: "read", status: "done", isError: false },
        { callId: "C1/k2", name: "bash", status: "running" },
      ]),
    ).toEqual([
      { type: "code_mode:external_result", message: "read" },
      { type: "code_mode:external_call", message: "bash" },
    ]);
  });
});
