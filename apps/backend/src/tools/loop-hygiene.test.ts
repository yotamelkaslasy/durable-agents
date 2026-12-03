import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { TranscriptContext } from "@earendil-works/pi-ai";
import { HostConversationContext } from "@durable-agents/host-session";
import {
  cleanupTempDirs,
  openToolHarness,
  tempDir,
  textOf,
  toolTurn,
  type ToolHarness,
} from "./test-harness.js";

after(cleanupTempDirs);

/** The text blocks one model request carried, joined; tool calls are dropped. */
function requestText(context: TranscriptContext | undefined): string {
  return (context?.messages ?? [])
    .flatMap((message) => {
      if (typeof message.content === "string") return [message.content];
      return message.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    })
    .join("\n");
}

/** The one loop-check entry the conversation committed, when it has one. */
async function loopEntries(opened: ToolHarness): Promise<
  readonly {
    readonly data?: unknown;
    readonly model?: readonly { readonly content: unknown }[];
  }[]
> {
  const conversation = await opened.harness.conversation(opened.conversationId, BACKGROUND_CONTEXT);
  if (conversation === undefined) return [];
  const view = await conversation.context(BACKGROUND_CONTEXT);
  return view.entries.filter(
    (entry) =>
      entry.kind === "da.context" &&
      typeof entry.data === "object" &&
      entry.data !== null &&
      (entry.data as { source?: unknown }).source === "loop-hygiene",
  );
}

/**
 * The runtime-context owner over the harness's one loop detector. The cast options are the
 * same ones `instruction-policy.test.ts` uses: this suite never assembles a prompt, so it
 * supplies the narrow shape the reminder writer reads.
 */
function ownerOf(opened: ToolHarness, reported: unknown[]): HostConversationContext {
  const options = {} as ConstructorParameters<typeof HostConversationContext>[0];
  return new HostConversationContext({
    runtime: opened.harness,
    context: BACKGROUND_CONTEXT,
    prompt: {} as typeof options.prompt,
    instructions: {
      config: { maxBytes: 1000 } as typeof options.instructions.config,
      userGlobalRoots: [],
    },
    windowOf: () => undefined,
    skills: {} as typeof options.skills,
    loopHygiene: opened.loopHygiene,
    onReport: (error) => reported.push(error),
  });
}

test(
  "four identical calls commit one gentle reminder and reach the next request",
  { timeout: 20_000 },
  async () => {
    const workspace = await tempDir("da-loop-");
    await writeFile(join(workspace, "a.txt"), "needle\n");
    const requests: (TranscriptContext | undefined)[] = [];
    const reported: unknown[] = [];
    const steps = [
      toolTurn("grep_files", { pattern: "needle" }, "loop-call-1"),
      toolTurn("grep_files", { pattern: "needle" }, "loop-call-2"),
      toolTurn("grep_files", { pattern: "needle" }, "loop-call-3"),
      toolTurn("grep_files", { pattern: "needle" }, "loop-call-4"),
    ];
    let owner: HostConversationContext | undefined;
    const opened = await openToolHarness({
      workspace,
      reply: (_prompt, context) => {
        requests.push(context);
        return steps.shift() ?? "done";
      },
      onRepeatCall: (repeat) => owner?.admitLoopReminder(repeat.sessionId, repeat),
      onRepeatCallError: (error) => reported.push(error),
    });
    owner = ownerOf(opened, reported);
    try {
      await opened.run("go", "loop-request-1");

      const results = await opened.toolResults();
      assert.equal(results.length, 4);
      // The third call was not refused and every result is the tool's own.
      for (const result of results) assert.notEqual(result.isError, true);
      // The fourth call's result is unchanged by the reminder.
      assert.equal(textOf(results[3] as never), textOf(results[0] as never));

      const entries = await loopEntries(opened);
      assert.equal(entries.length, 1);
      const reminder = entries[0];
      assert.ok(reminder !== undefined);
      assert.equal((reminder.data as { form?: unknown }).form, "loop-check");
      assert.equal((reminder.data as { tool?: unknown }).tool, "grep_files");
      assert.equal((reminder.data as { count?: unknown }).count, 3);
      assert.match(
        String(reminder.model?.[0]?.content),
        /^You are repeating the exact same tool call/,
      );

      // The third result's boundary placed the entry, so the next request carries it.
      assert.match(requestText(requests[3]), /You are repeating the exact same tool call/);
      assert.deepEqual(reported, []);
    } finally {
      await opened.close();
    }
  },
);

test(
  "a refused call still advances the chain and commits the reminder",
  { timeout: 20_000 },
  async () => {
    const workspace = await tempDir("da-loop-refused-");
    await writeFile(join(workspace, "existing.txt"), "old body\n");
    const reported: unknown[] = [];
    const steps = [
      toolTurn("write", { path: "existing.txt", content: "new body" }, "write-1"),
      toolTurn("write", { path: "existing.txt", content: "new body" }, "write-2"),
      toolTurn("write", { path: "existing.txt", content: "new body" }, "write-3"),
    ];
    let owner: HostConversationContext | undefined;
    const opened = await openToolHarness({
      workspace,
      reply: () => steps.shift() ?? "done",
      onRepeatCall: (repeat) => owner?.admitLoopReminder(repeat.sessionId, repeat),
      onRepeatCallError: (error) => reported.push(error),
    });
    owner = ownerOf(opened, reported);
    try {
      await opened.run("go", "loop-request-refused");

      const results = await opened.toolResults();
      assert.equal(results.length, 3);
      for (const result of results) {
        assert.equal(result.isError, true);
        assert.equal((result.details as { code?: unknown }).code, "FS_NOT_OBSERVED");
        assert.match(textOf(result), /read the file first/);
      }

      const entries = await loopEntries(opened);
      assert.equal(entries.length, 1);
      const reminder = entries[0];
      assert.ok(reminder !== undefined);
      assert.equal((reminder.data as { count?: unknown }).count, 3);
      assert.deepEqual(reported, []);
    } finally {
      await opened.close();
    }
  },
);
