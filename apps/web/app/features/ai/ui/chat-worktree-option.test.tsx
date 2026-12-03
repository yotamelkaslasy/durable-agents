import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { GitSummaryView } from "@durable-agents/contracts";
import { ChatWorktreeOption } from "./chat-worktree-option.tsx";

const GIT: GitSummaryView = {
  repository: true,
  workspaceIsRoot: true,
  head: "attached",
  branch: "main",
  changes: [],
  total: 0,
  omitted: 0,
  truncated: false,
};

describe("ChatWorktreeOption", () => {
  it("renders the current branch and a labelled native checkbox without creating anything", () => {
    const onCheckedChange = vi.fn();
    const { container } = render(
      <ChatWorktreeOption
        git={GIT}
        offer={{ kind: "ready" }}
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    expect(screen.getByText("main").getAttribute("title")).toBe("Current branch: main");
    const checkbox = screen.getByRole("checkbox", { name: "New worktree" }) as HTMLInputElement;
    expect(checkbox.name).toBe("new-worktree");
    expect(checkbox.id).not.toBe("");
    expect(checkbox.checked).toBe(false);
    checkbox.focus();
    expect(document.activeElement).toBe(checkbox);
    expect(checkbox.title).toBe(checkbox.closest("label")?.title);
    expect(checkbox.closest("label")?.title).toBe(
      "Create this session's branch and checkout when you send the first message. This checkout is kept until you remove it with git worktree remove and git branch -D.",
    );
    expect(
      container
        .querySelector('[data-worktree-offer="ready"]')
        ?.getAttribute("data-worktree-checked"),
    ).toBe("false");
    fireEvent.click(checkbox);
    expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
  });
  it("uses the head fact for detached copy, never the branch label", () => {
    render(
      <ChatWorktreeOption
        git={{ ...GIT, branch: "HEAD", head: "detached" }}
        offer={{ kind: "ready" }}
        checked
        onCheckedChange={() => {}}
      />,
    );
    expect(screen.getByText("Detached HEAD").getAttribute("title")).toBe("HEAD is detached");
    expect(screen.queryByText("HEAD")).toBeNull();
    expect(
      (screen.getByRole("checkbox", { name: "New worktree" }) as HTMLInputElement).checked,
    ).toBe(true);
  });
  it("renders the unborn branch and associates its disabled reason", () => {
    const onCheckedChange = vi.fn();
    render(
      <ChatWorktreeOption
        git={{ ...GIT, head: "unborn" }}
        offer={{ kind: "disabled", reason: "The branch has no commit yet." }}
        checked={false}
        onCheckedChange={onCheckedChange}
      />,
    );
    expect(screen.getByText("main").getAttribute("title")).toBe("This branch has no commit yet");
    const checkbox = screen.getByRole("checkbox", { name: "New worktree" }) as HTMLInputElement;
    expect(checkbox.disabled).toBe(true);
    const reason = screen.getByText("The branch has no commit yet.");
    expect(checkbox.getAttribute("aria-describedby")).toBe(reason.id);
  });
  it.each([
    "This workspace is inside a repository but is not its root.",
    "A read-only session cannot create a worktree.",
  ])("renders disabled reason: %s", (reason) => {
    render(
      <ChatWorktreeOption
        git={GIT}
        offer={{ kind: "disabled", reason }}
        checked={false}
        onCheckedChange={() => {}}
      />,
    );
    expect(screen.getByText(reason)).toBeTruthy();
    expect(
      (screen.getByRole("checkbox", { name: "New worktree" }) as HTMLInputElement).disabled,
    ).toBe(true);
  });
  it("renders no control for an absent offer", () => {
    const { container } = render(
      <ChatWorktreeOption
        git={GIT}
        offer={{ kind: "absent" }}
        checked={false}
        onCheckedChange={() => {}}
      />,
    );
    expect(container.childElementCount).toBe(0);
  });
});
