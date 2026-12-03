import { describe, expect, it } from "vite-plus/test";
import {
  COLLAPSE_TIMINGS,
  COLLAPSE_TIMING_LABELS,
  DEFAULT_COLLAPSE_TIMING,
  DEFAULT_FOLDED_REPLIES,
  DEFAULT_WORK_DETAILS_MODE,
  FOLDED_REPLIES,
  FOLDED_REPLIES_LABELS,
  WORK_DETAILS_LABELS,
  WORK_DETAILS_MODES,
  asCollapseTiming,
  asFoldedReplies,
  asWorkDetailsMode,
  presentationPolicyFor,
  type ChatPresentationPolicy,
  type WorkDetailsMode,
} from "./work-details.js";

/**
 * The published table, restated cell by cell. The test walks it rather than
 * asserting the implementation against itself: a policy edit has to edit both.
 * The two independent preferences are not in the table: they are resolved by
 * `presentationPolicyFor` and asserted separately.
 */
type ModeShape = Omit<ChatPresentationPolicy, "mode" | "collapseTiming" | "foldedReplies">;

const TABLE: Record<WorkDetailsMode, ModeShape> = {
  compact: {
    foldCompletedTurns: true,
    stepGrouping: "collapsed",
    liveProcessDetail: false,
    settledReasoningPreview: false,
  },
  standard: {
    foldCompletedTurns: true,
    stepGrouping: "collapsed",
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  detailed: {
    foldCompletedTurns: true,
    stepGrouping: "history",
    liveProcessDetail: true,
    settledReasoningPreview: true,
  },
  verbose: {
    foldCompletedTurns: false,
    stepGrouping: "none",
    liveProcessDetail: false,
    settledReasoningPreview: true,
  },
};

describe("the work-details policy table", () => {
  it("walks every cell of all four modes", () => {
    for (const mode of WORK_DETAILS_MODES) {
      const policy = presentationPolicyFor(mode);
      const expected = TABLE[mode];
      expect(policy.mode, mode).toBe(mode);
      expect(policy.foldCompletedTurns, `${mode}.foldCompletedTurns`).toBe(
        expected.foldCompletedTurns,
      );
      expect(policy.stepGrouping, `${mode}.stepGrouping`).toBe(expected.stepGrouping);
      expect(policy.liveProcessDetail, `${mode}.liveProcessDetail`).toBe(
        expected.liveProcessDetail,
      );
      expect(policy.settledReasoningPreview, `${mode}.settledReasoningPreview`).toBe(
        expected.settledReasoningPreview,
      );
    }
  });

  it("publishes exactly the four modes, defaulting to detailed", () => {
    expect([...WORK_DETAILS_MODES]).toEqual(["compact", "standard", "detailed", "verbose"]);
    expect(DEFAULT_WORK_DETAILS_MODE).toBe("detailed");
    for (const mode of WORK_DETAILS_MODES) expect(WORK_DETAILS_LABELS[mode]).toBeTruthy();
  });

  it("gives a reader one stable object per mode and preference combination", () => {
    for (const mode of WORK_DETAILS_MODES) {
      expect(presentationPolicyFor(mode)).toBe(presentationPolicyFor(mode));
    }
    const policies = WORK_DETAILS_MODES.map((mode) => presentationPolicyFor(mode));
    expect(new Set(policies).size).toBe(WORK_DETAILS_MODES.length);
    expect(presentationPolicyFor("detailed", "next-input", "final")).toBe(
      presentationPolicyFor("detailed", "next-input", "final"),
    );
    expect(presentationPolicyFor("detailed", "next-input", "final")).not.toBe(
      presentationPolicyFor("detailed", "completion", "final"),
    );
    expect(presentationPolicyFor("detailed", "completion", "final")).not.toBe(
      presentationPolicyFor("detailed", "completion", "all"),
    );
  });

  it("carries both independent preferences, defaulting to on-completion and all-replies", () => {
    expect([...COLLAPSE_TIMINGS]).toEqual(["completion", "next-input"]);
    expect([...FOLDED_REPLIES]).toEqual(["all", "final"]);
    expect(DEFAULT_COLLAPSE_TIMING).toBe("completion");
    expect(DEFAULT_FOLDED_REPLIES).toBe("all");
    for (const timing of COLLAPSE_TIMINGS) expect(COLLAPSE_TIMING_LABELS[timing]).toBeTruthy();
    for (const replies of FOLDED_REPLIES) expect(FOLDED_REPLIES_LABELS[replies]).toBeTruthy();
    const defaults = presentationPolicyFor("detailed");
    expect(defaults.collapseTiming).toBe(DEFAULT_COLLAPSE_TIMING);
    expect(defaults.foldedReplies).toBe(DEFAULT_FOLDED_REPLIES);
    const explicit = presentationPolicyFor("compact", "next-input", "final");
    expect(explicit.mode).toBe("compact");
    expect(explicit.collapseTiming).toBe("next-input");
    expect(explicit.foldedReplies).toBe("final");
  });

  it("folds a stored string onto each union", () => {
    expect(asWorkDetailsMode("verbose")).toBe("verbose");
    expect(asWorkDetailsMode("unknown")).toBeNull();
    expect(asWorkDetailsMode(null)).toBeNull();
    expect(asWorkDetailsMode(undefined)).toBeNull();
    expect(asCollapseTiming("next-input")).toBe("next-input");
    expect(asCollapseTiming("later")).toBeNull();
    expect(asCollapseTiming(null)).toBeNull();
    expect(asFoldedReplies("final")).toBe("final");
    expect(asFoldedReplies("some")).toBeNull();
    expect(asFoldedReplies(undefined)).toBeNull();
  });
});
