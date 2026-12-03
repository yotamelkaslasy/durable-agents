import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ConversationTabs } from "@durable-agents/client-conversation";
import { CHAT_VIEW_STORAGE_KEY, useChatViewStore } from "@durable-agents/client-store";

import { ConversationSeat } from "./conversation.tsx";

const selected = (name: string) => screen.getByRole("tab", { name }).getAttribute("aria-selected");

function seat() {
  return (
    <ConversationSeat>
      <ConversationTabs />
    </ConversationSeat>
  );
}

/**
 * The app's conversation seat: the composition test for the target registry. The registry
 * itself and the strip's semantics are covered in `@durable-agents/client-conversation`;
 * this file pins what the app adds — the stored preference, its hydration on mount, and
 * the one roster the header and the panel share.
 */
describe("ConversationSeat", () => {
  beforeEach(() => {
    localStorage.removeItem(CHAT_VIEW_STORAGE_KEY);
    useChatViewStore.setState({ view: null, hasHydrated: false });
  });

  it("renders the app's roster: Chat and Trajectory", () => {
    render(seat());
    expect(screen.getByRole("tablist").getAttribute("data-chat-view-tabs")).toBe("");
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Chat",
      "Trajectory",
    ]);
    expect(selected("Chat")).toBe("true");
  });

  it("hydrates the stored preference on mount", async () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: "trajectory" }));
    render(seat());

    await waitFor(() => expect(selected("Trajectory")).toBe("true"));
    expect(selected("Chat")).toBe("false");
  });

  it("selects Chat for a stored id that resolves to no registered target", async () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: "missing" }));
    render(seat());

    await waitFor(() => expect(selected("Chat")).toBe("true"));
    expect(selected("Trajectory")).toBe("false");
  });

  it("persists the clicked target and re-hydrates it on a later mount", async () => {
    const first = render(seat());
    fireEvent.click(screen.getByRole("tab", { name: "Trajectory" }));
    expect(useChatViewStore.getState().view).toBe("trajectory");
    const snapshot = localStorage.getItem(CHAT_VIEW_STORAGE_KEY);
    expect(snapshot).toBe('{"view":"trajectory"}');
    first.unmount();

    useChatViewStore.setState({ view: null, hasHydrated: false });
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, snapshot as string);
    render(seat());
    await waitFor(() => expect(selected("Trajectory")).toBe("true"));
  });

  it("hydrates the server's default tree without a mismatch, then applies the stored view", async () => {
    localStorage.setItem(CHAT_VIEW_STORAGE_KEY, JSON.stringify({ view: "trajectory" }));

    // The server cannot see the reader's storage, so it renders the default target.
    const html = renderToString(seat());
    expect(html).toMatch(/aria-selected="true"[^>]*>Chat<\/button>/);
    expect(html).toMatch(/aria-selected="false"[^>]*>Trajectory<\/button>/);

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    const errors: unknown[] = [];
    const errorSpy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args);
    });
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, seat());
    });
    errorSpy.mockRestore();

    expect(errors).toEqual([]);
    await waitFor(() => expect(selected("Trajectory")).toBe("true"));

    await act(async () => {
      root?.unmount();
    });
    container.remove();
  });
});
