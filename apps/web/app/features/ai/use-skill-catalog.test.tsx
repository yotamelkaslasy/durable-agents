import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import type { SkillContent, SkillListItem } from "@durable-agents/contracts";

import { useSkillCatalog, useSkillPreview, type SkillReadLink } from "./use-skill-catalog.ts";

/**
 * The app-owned skills hooks: the catalog read's two triggers, the session switch, the
 * failure tier, and the preview dialog's read/last-click-wins.
 * The wire wrappers are faked at the `LocalClient` seam; those wrappers own the session
 * handle and are covered by their own package's test.
 */

const SESSION = "session-1";

const CATALOG: readonly SkillListItem[] = [
  { name: "deploy", description: "Ship the build.", modelInvocable: true },
  { name: "user-only", description: "User-explicit only.", modelInvocable: false },
];

const CONTENT: SkillContent = {
  name: "deploy",
  description: "Ship the build.",
  content: "# Deploy\n\nRun the pipeline.",
};

type SkillsRead = (
  sessionId: string,
) => Promise<
  | { readonly status: "ok"; readonly value: readonly SkillListItem[] }
  | { readonly status: "skipped" }
  | { readonly status: "failed"; readonly cause: unknown }
>;

type ContentRead = (
  sessionId: string,
  name: string,
) => Promise<
  | { readonly status: "ok"; readonly value: SkillContent | undefined }
  | { readonly status: "skipped" }
  | { readonly status: "failed"; readonly cause: unknown }
>;

function fakeLink(skills: SkillsRead, content: ContentRead): SkillReadLink {
  return { loadSkills: skills, loadSkillContent: content } as unknown as SkillReadLink;
}

/** One externally settled promise, for the out-of-order read test. */
function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const okSkills =
  (rows: readonly SkillListItem[] = CATALOG): SkillsRead =>
  () =>
    Promise.resolve({ status: "ok", value: rows });

describe("useSkillCatalog", () => {
  it("reads once when a session opens and serves the rows", async () => {
    const loadSkills = vi.fn(okSkills());
    const { result } = renderHook(() =>
      useSkillCatalog(
        fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" })),
        SESSION,
        false,
        true,
      ),
    );

    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));
    expect(loadSkills).toHaveBeenCalledExactlyOnceWith(SESSION);
  });

  it("waits for a ready runtime before the session-open read, so a cold load logs nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // The host refuses this read until the grant lands; the model of a cold load is a link
    // whose runtime is still being acquired. The gate must keep the read from running at all.
    let granted = false;
    const loadSkills = vi.fn<SkillsRead>(() =>
      Promise.resolve(
        granted
          ? { status: "ok", value: CATALOG }
          : {
              status: "failed",
              cause: new Error("The shared runtime is not ready for this generation."),
            },
      ),
    );
    const link = fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" }));
    const { result, rerender } = renderHook(
      ({ runtimeReady }: { runtimeReady: boolean }) =>
        useSkillCatalog(link, SESSION, false, runtimeReady),
      { initialProps: { runtimeReady: false } },
    );

    expect(loadSkills).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();

    granted = true;
    rerender({ runtimeReady: true });

    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));
    expect(loadSkills).toHaveBeenCalledExactlyOnceWith(SESSION);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("holds the menu-open read while the runtime is unavailable", async () => {
    const loadSkills = vi.fn(okSkills());
    const link = fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" }));
    const { result, rerender } = renderHook(
      ({ menuOpen, runtimeReady }: { menuOpen: boolean; runtimeReady: boolean }) =>
        useSkillCatalog(link, SESSION, menuOpen, runtimeReady),
      { initialProps: { menuOpen: false, runtimeReady: true } },
    );
    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));
    expect(loadSkills).toHaveBeenCalledTimes(1);

    rerender({ menuOpen: false, runtimeReady: false });
    rerender({ menuOpen: true, runtimeReady: false });
    expect(loadSkills).toHaveBeenCalledTimes(1);

    rerender({ menuOpen: true, runtimeReady: true });
    await waitFor(() => expect(loadSkills).toHaveBeenCalledTimes(2));
  });

  it("re-reads on every menu open, so a skill added mid-session appears", async () => {
    const next = [{ name: "added", description: "Added on disk.", modelInvocable: true }];
    const loadSkills = vi
      .fn<SkillsRead>()
      .mockResolvedValueOnce({ status: "ok", value: CATALOG })
      .mockResolvedValue({ status: "ok", value: next });
    const link = fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" }));
    const { result, rerender } = renderHook(
      ({ menuOpen }: { menuOpen: boolean }) => useSkillCatalog(link, SESSION, menuOpen, true),
      { initialProps: { menuOpen: false } },
    );
    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));

    rerender({ menuOpen: true });
    await waitFor(() => expect(result.current.skills).toEqual(next));
    expect(loadSkills).toHaveBeenCalledTimes(2);

    rerender({ menuOpen: false });
    rerender({ menuOpen: true });
    await waitFor(() => expect(loadSkills).toHaveBeenCalledTimes(3));
  });

  it("leaves the group omitted on a failed read, logs it, and retries on the next open", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const loadSkills = vi
      .fn<SkillsRead>()
      .mockResolvedValueOnce({ status: "failed", cause: new Error("offline") })
      .mockResolvedValue({ status: "ok", value: CATALOG });
    const link = fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" }));
    const { result, rerender } = renderHook(
      ({ menuOpen }: { menuOpen: boolean }) => useSkillCatalog(link, SESSION, menuOpen, true),
      { initialProps: { menuOpen: false } },
    );

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(result.current.skills).toEqual([]);

    rerender({ menuOpen: true });
    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));
    expect(loadSkills).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it("drops the rows when the session changes and serves the new session's read", async () => {
    const loadSkills = vi.fn<SkillsRead>((id: string) =>
      Promise.resolve({ status: "ok", value: id === SESSION ? CATALOG : [] }),
    );
    const link = fakeLink(loadSkills, () => Promise.resolve({ status: "skipped" }));
    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) => useSkillCatalog(link, sessionId, false, true),
      { initialProps: { sessionId: SESSION } },
    );
    await waitFor(() => expect(result.current.skills).toEqual(CATALOG));

    rerender({ sessionId: "session-2" });
    expect(result.current.skills).toEqual([]);
    await waitFor(() => expect(loadSkills).toHaveBeenLastCalledWith("session-2"));
  });
});

describe("useSkillPreview", () => {
  it("reads one definition and opens the dialog with it", async () => {
    const loadSkillContent = vi.fn<ContentRead>(() =>
      Promise.resolve({ status: "ok", value: CONTENT }),
    );
    const link = fakeLink(okSkills(), loadSkillContent);
    const { result } = renderHook(() => useSkillPreview(link, SESSION));
    expect(result.current.open).toBe(false);

    result.current.openSkill("deploy");

    await waitFor(() => expect(result.current.skill).toEqual(CONTENT));
    expect(result.current.open).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(loadSkillContent).toHaveBeenCalledExactlyOnceWith(SESSION, "deploy");
  });

  it("states a refused read in the host's words and keeps the dialog open", async () => {
    const loadSkillContent = vi.fn<ContentRead>(() =>
      Promise.resolve({ status: "failed", cause: new Error("the host refused the read") }),
    );
    const { result } = renderHook(() =>
      useSkillPreview(fakeLink(okSkills(), loadSkillContent), SESSION),
    );

    result.current.openSkill("deploy");

    await waitFor(() => expect(result.current.error).toContain("the host refused the read"));
    expect(result.current.open).toBe(true);
    expect(result.current.skill).toBeUndefined();
  });

  it("lets the newest click own the dialog when reads settle out of order", async () => {
    const first = deferred<{ readonly status: "ok"; readonly value: SkillContent | undefined }>();
    const second = deferred<{ readonly status: "ok"; readonly value: SkillContent | undefined }>();
    const loadSkillContent = vi
      .fn<ContentRead>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { result } = renderHook(() =>
      useSkillPreview(fakeLink(okSkills(), loadSkillContent), SESSION),
    );

    result.current.openSkill("first");
    result.current.openSkill("second");
    const other: SkillContent = { ...CONTENT, name: "second" };
    second.resolve({ status: "ok", value: other });
    first.resolve({ status: "ok", value: CONTENT });

    await waitFor(() => expect(result.current.skill).toEqual(other));
  });

  it("closes and clears on setOpen(false)", async () => {
    const { result } = renderHook(() =>
      useSkillPreview(
        fakeLink(okSkills(), () => Promise.resolve({ status: "ok", value: CONTENT })),
        SESSION,
      ),
    );
    result.current.openSkill("deploy");
    await waitFor(() => expect(result.current.skill).toEqual(CONTENT));

    act(() => {
      result.current.setOpen(false);
    });

    expect(result.current.open).toBe(false);
    expect(result.current.skill).toBeUndefined();
  });
});
