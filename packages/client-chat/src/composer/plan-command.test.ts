import { describe, expect, it, vi } from "vite-plus/test";

import {
  isPlanCommandDraft,
  parsePlanCommand,
  PLAN_USAGE_TEXT,
  runPlanCommand,
} from "./plan-command.ts";

describe("parsePlanCommand", () => {
  it("reads the three forms and rejects everything else", () => {
    expect(parsePlanCommand("/plan")).toEqual({ kind: "on" });
    expect(parsePlanCommand("  /plan on  ")).toEqual({ kind: "on" });
    expect(parsePlanCommand("/plan OFF")).toEqual({ kind: "off" });
    expect(parsePlanCommand("/plan maybe")).toEqual({ kind: "invalid" });
    expect(parsePlanCommand("/compact")).toEqual({ kind: "invalid" });
    expect(parsePlanCommand("plan on")).toEqual({ kind: "invalid" });
  });

  it("does not read a longer word as the command", () => {
    expect(parsePlanCommand("/plans")).toEqual({ kind: "invalid" });
    expect(parsePlanCommand("/planning on")).toEqual({ kind: "invalid" });
  });
});

describe("isPlanCommandDraft", () => {
  it("is the draft gate the composer closes over", () => {
    expect(isPlanCommandDraft("/plan")).toBe(true);
    expect(isPlanCommandDraft(" /plan off ")).toBe(true);
    expect(isPlanCommandDraft("/plan sideways")).toBe(true);
    expect(isPlanCommandDraft("/plans")).toBe(false);
    expect(isPlanCommandDraft("")).toBe(false);
  });
});

describe("runPlanCommand", () => {
  it("awaits the host setter for both verbs and states the reference's sentences", async () => {
    const setPlanMode = vi.fn(async () => {});

    await expect(runPlanCommand("/plan on", setPlanMode)).resolves.toEqual({
      ok: true,
      text: "Plan mode is on: write-class calls are held until you approve a plan.",
    });
    expect(setPlanMode).toHaveBeenLastCalledWith(true);

    await expect(runPlanCommand("/plan off", setPlanMode)).resolves.toEqual({
      ok: true,
      text: "Plan mode is off.",
    });
    expect(setPlanMode).toHaveBeenLastCalledWith(false);
  });

  it("enters plan mode for a bare /plan", async () => {
    const setPlanMode = vi.fn(async () => {});

    await expect(runPlanCommand("/plan", setPlanMode)).resolves.toEqual({
      ok: true,
      text: "Plan mode is on: write-class calls are held until you approve a plan.",
    });
    expect(setPlanMode).toHaveBeenCalledWith(true);
  });

  it("states the usage for a bad verb and never writes the mode", async () => {
    const setPlanMode = vi.fn(async () => {});

    for (const draft of ["/plan sideways", "/compact"]) {
      await expect(runPlanCommand(draft, setPlanMode)).resolves.toEqual({
        ok: false,
        text: PLAN_USAGE_TEXT,
      });
    }
    expect(setPlanMode).not.toHaveBeenCalled();
  });

  it("turns a refused host write into the failure arm with the host's words", async () => {
    const setPlanMode = vi.fn(async () => {
      throw new Error("plan mode is not available in this session");
    });

    await expect(runPlanCommand("/plan on", setPlanMode)).resolves.toEqual({
      ok: false,
      text: "plan mode is not available in this session",
    });
  });

  it("never claims a mode it could not write when the cause carries no words", async () => {
    await expect(
      runPlanCommand("/plan off", async () => {
        throw new Error("");
      }),
    ).resolves.toEqual({ ok: false, text: "Could not change plan mode" });
  });
});
