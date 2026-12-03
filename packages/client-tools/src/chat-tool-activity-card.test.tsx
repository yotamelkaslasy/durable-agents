import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";
import { ChatToolActivityCard } from "./chat-tool-activity-card.js";
import { toolActivityView } from "./tool-activity-view.js";
import type { ToolRowState } from "@durable-agents/contracts";

function card(name: string, input: unknown, resolved: unknown, rowState: ToolRowState = "ok") {
  const model = toolActivityView({ name, input, resolved, rowState });
  if (model === null) throw new Error("fixture should decode");
  return render(<ChatToolActivityCard model={model} />);
}

describe("tool activity cards", () => {
  it("shows the message and recipient, not the argument envelope or an invented reply", () => {
    const { container } = card(
      "send_message",
      { agent_id: "timing", message: "Keep the authoritative branch." },
      { delivery: "admitted", messageId: "45275" },
    );
    expect(screen.getByRole("region", { name: "Message to timing" })).toBeTruthy();
    expect(screen.getByText("Keep the authoritative branch.")).toBeTruthy();
    expect(screen.getByText("Sent")).toBeTruthy();
    expect(screen.getByText(/not the agent’s reply/)).toBeTruthy();
    expect(screen.getByText("Call details")).toBeTruthy();
    expect(container.textContent).not.toContain('"agent_id"');
  });

  it.each(["running", "stopped", "error", "ok"] as const)(
    "never marks an unacknowledged message sent (%s)",
    (state) => {
      const { container } = card(
        "send_message",
        { agent_id: "timing", message: "Hello" },
        undefined,
        state,
      );
      expect(container.textContent).not.toContain("Sent");
      if (state === "ok") expect(container.textContent).toContain("No result was recorded");
    },
  );

  it("distinguishes a wait timeout from cancellation and retains the target/limit", () => {
    card(
      "wait_agent",
      { agent_id: "timing", timeout_ms: 30000 },
      { id: "uuid", label: "Inspect timing", status: "timedOut" },
    );
    expect(screen.getByText("timed out")).toBeTruthy();
    expect(screen.getByText(/wait did not cancel it/)).toBeTruthy();
    expect(screen.getByText("30s")).toBeTruthy();
  });

  it("shows an agent closing response as content", () => {
    card(
      "wait_agent",
      { agent_id: "review" },
      {
        id: "uuid",
        label: "Review",
        status: "settled",
        stopReason: "completed",
        output: "Checked all boundaries.\nNo issues.",
      },
    );
    expect(screen.getByRole("region", { name: "Agent response" }).textContent).toContain(
      "Checked all boundaries.",
    );
    expect(screen.getByText("settled")).toBeTruthy();
  });

  it("renders job output as terminal text with no per-line receipt markup", () => {
    const { container } = card(
      "job_output",
      { id: "job-1" },
      {
        id: "job-1",
        kind: "bash",
        label: "Run tests",
        status: "completed",
        lossy: false,
        offset: 0,
        startedAt: 1,
        durationMs: 300,
        text: "✔ first test\n✔ second test\n",
        result: "Command exited with code 0",
        detail: "Command exited with code 0",
      },
    );
    expect(screen.getByText("Run tests")).toBeTruthy();
    expect(screen.getByText("Command exited with code 0")).toBeTruthy();
    expect(container.querySelector("pre")?.textContent).toContain("✔ second test");
    expect(container.querySelectorAll("[data-tool-detail-line]")).toHaveLength(0);
  });

  it("keeps the terminal result of a silent failed job", () => {
    const { container } = card(
      "job_output",
      { id: "job-1" },
      {
        id: "job-1",
        kind: "bash",
        label: "Silent failed command",
        status: "failed",
        lossy: false,
        offset: 0,
        startedAt: 1,
        durationMs: 50,
        text: "",
        result: "Command exited with code 23",
        detail: "Command exited with code 23",
      },
    );
    expect(screen.getByText("failed")).toBeTruthy();
    expect(screen.getByText("Command exited with code 23")).toBeTruthy();
    expect(screen.queryByText("Exit code")).toBeNull();
    expect(container.textContent).toContain("No new output in this read.");
  });

  it("keeps a live user-steered reason and the producer's progress line", () => {
    card(
      "job_output",
      { id: "job-1" },
      {
        id: "job-1",
        kind: "bash",
        label: "Long command",
        status: "running",
        lossy: false,
        offset: 0,
        startedAt: 1,
        durationMs: 50,
        text: "",
        detail: "user steered",
        progress: "Checking files",
      },
    );
    expect(screen.getByText("running")).toBeTruthy();
    expect(screen.getByText("user steered · Checking files")).toBeTruthy();
  });

  it("shows memory operations and measured usage without JSON", () => {
    const { container } = card(
      "memory",
      {
        store: "agent-notes",
        operations: [
          {
            kind: "replace",
            substring: "old decision",
            content: "New decision\nWith full context",
          },
        ],
      },
      {
        store: "agent-notes",
        usedChars: 1984,
        capChars: 2200,
        usagePct: 90,
        operationsApplied: 1,
        entries: [],
      },
    );
    expect(screen.getByText("Replace entry")).toBeTruthy();
    expect(screen.getByText("old decision")).toBeTruthy();
    expect(screen.getByText("1 operation applied")).toBeTruthy();
    expect(screen.getByRole("meter", { name: "Memory usage" }).getAttribute("value")).toBe("1984");
    expect(container.textContent).toContain("1,984 / 2,200 characters");
    expect(container.textContent).not.toContain('"operations"');
  });

  it("keeps failed memory mutations as requests, never applied changes", () => {
    const model = toolActivityView({
      name: "memory",
      input: { store: "agent-notes", operations: [{ kind: "remove", substring: "entry" }] },
      resolved: undefined,
      rowState: "error",
      failureMessage: "No unique match",
    });
    if (!model) throw new Error("fixture should decode");
    render(<ChatToolActivityCard model={model} />);
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText(/No unique match/)).toBeTruthy();
    expect(screen.queryByText("Updated")).toBeNull();
  });

  it("renders a memory snapshot including an empty store", () => {
    card(
      "memory",
      { store: "user-profile" },
      { usedChars: 0, capChars: 1375, operationsApplied: 0, entries: [] },
    );
    expect(screen.getByText("Memory snapshot")).toBeTruthy();
    expect(screen.getByText("This memory store is empty.")).toBeTruthy();
  });

  it.each(["send_message", "wait_agent", "job_output", "memory"])(
    "keeps an undecodable %s result on the honest generic path",
    (name) => {
      const inputs: Record<string, Record<string, unknown>> = {
        send_message: { agent_id: "review", message: "Hello" },
        wait_agent: { agent_id: "review" },
        job_output: { id: "job-1" },
        memory: { store: "agent-notes" },
      };
      expect(
        toolActivityView({
          name,
          input: inputs[name],
          resolved: { unexpected: "Do not drop this" },
          rowState: "ok",
        }),
      ).toBeNull();
    },
  );

  it("does not call an unrecorded memory snapshot empty", () => {
    card(
      "memory",
      { store: "agent-notes" },
      { usedChars: 40, capChars: 2200, operationsApplied: 0 },
    );
    expect(screen.getByText("Snapshot contents were not recorded.")).toBeTruthy();
    expect(screen.queryByText("This memory store is empty.")).toBeNull();
  });

  it("retains a call failure alongside a decoded receipt", () => {
    const model = toolActivityView({
      name: "memory",
      input: { store: "agent-notes", operations: [{ kind: "add", entry: "entry" }] },
      resolved: { usedChars: 5, capChars: 2200, operationsApplied: 1, entries: [] },
      rowState: "error",
      failureMessage: "Follow-up failed",
    });
    if (!model) throw new Error("fixture should decode");
    render(<ChatToolActivityCard model={model} />);
    expect(screen.getByText("Failed")).toBeTruthy();
    expect(screen.getByText(/Follow-up failed/)).toBeTruthy();
    expect(screen.getByText("1 operation applied")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Add entry content" }).getAttribute("tabindex")).toBe(
      "0",
    );
  });

  it("declines malformed inputs rather than inventing receipts", () => {
    expect(
      toolActivityView({
        name: "memory",
        input: { store: "agent-notes", operations: [{ kind: "rename" }] },
        resolved: {},
        rowState: "ok",
      }),
    ).toBeNull();
    expect(
      toolActivityView({ name: "send_message", input: {}, resolved: {}, rowState: "ok" }),
    ).toBeNull();
  });
});
