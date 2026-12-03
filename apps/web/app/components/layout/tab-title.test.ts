import type { SessionSummary } from "@durable-agents/contracts";
import { describe, expect, it } from "vite-plus/test";

import { APP_TITLE, browserTabTitle, tabAttention } from "./tab-title.ts";

/** One rail row, with only the fields this module reads. */
function session(
  id: string,
  status?: SessionSummary["runStatus"],
  options: { readonly unread?: boolean; readonly archived?: boolean } = {},
): SessionSummary {
  return {
    id,
    role: "session",
    createdAt: 0,
    ...(status === undefined ? {} : { runStatus: status }),
    ...(options.unread === undefined ? {} : { completionUnread: options.unread }),
    ...(options.archived === undefined ? {} : { archived: options.archived }),
  };
}

const CALM = { unread: 0, needsInput: false, working: false };

describe("the browser tab title", () => {
  it("keeps a clean session's bare name", () => {
    expect(browserTabTitle("Fix the flaky test", CALM)).toBe(`Fix the flaky test · ${APP_TITLE}`);
  });

  it("names only the app when no session is open", () => {
    expect(browserTabTitle(undefined, CALM)).toBe(APP_TITLE);
  });

  it("counts finished runs the reader has not opened", () => {
    const attention = tabAttention([
      session("a", "completed", { unread: true }),
      session("b", "completed", { unread: true }),
      // A completed run the reader already opened is not a reminder.
      session("c", "completed"),
      session("e", "idle"),
    ]);
    expect(attention.unread).toBe(2);
    expect(attention.working).toBe(false);
    expect(browserTabTitle("Fix the flaky test", attention)).toBe(
      `(2) Fix the flaky test · ${APP_TITLE}`,
    );
  });

  it("marks a failure, and a blocked session speaks over a running one", () => {
    const failed = tabAttention([session("a", "completed"), session("b", "failed")]);
    expect(failed.needsInput).toBe(true);
    expect(browserTabTitle("Fix the flaky test", failed)).toBe(
      `⚠ Fix the flaky test · ${APP_TITLE}`,
    );

    const running = tabAttention([session("a", "running")]);
    expect(running.working).toBe(true);
    expect(browserTabTitle("Fix the flaky test", running)).toBe(
      `● Fix the flaky test · ${APP_TITLE}`,
    );

    // Blocked-or-failed is the mark; a running turn does not replace it.
    const both = tabAttention([session("a", "running"), session("b", "interrupted")]);
    expect(browserTabTitle("Fix the flaky test", both)).toBe(`⚠ Fix the flaky test · ${APP_TITLE}`);
  });

  it("never lets an archived row light the tab", () => {
    const attention = tabAttention([
      session("a", "failed", { archived: true }),
      session("b", "completed", { unread: true, archived: true }),
      session("c", "running", { archived: true }),
    ]);
    expect(attention).toEqual(CALM);
    expect(browserTabTitle("Fix the flaky test", attention)).toBe(
      `Fix the flaky test · ${APP_TITLE}`,
    );
  });

  it("reads an untitled session as its heading, never a draft", () => {
    // The caption is the rail's title fact; this module has no draft input, which is the
    // whole guarantee that unsent text cannot land in browser history.
    const untitled = browserTabTitle("New session", CALM);
    expect(untitled).toBe(`New session · ${APP_TITLE}`);
  });
});
