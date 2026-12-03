import assert from "node:assert/strict";
import { test } from "node:test";
import type { GenerationHooks, ToolExecutionApi } from "@earendil-works/pi-durable";
import {
  createHostReload,
  RELOAD_HOST_TOOL_NAME,
  type HostReloadPort,
  type HostReloadValidation,
} from "./reload.js";

/**
 * The selfdev reload tool and its round hooks, driven directly: the app's gate is
 * stubbed, nothing is compiled and no process exists. The integration suites in
 * `apps/backend/src/tools/reload.test.ts` and `apps/backend/src/reload-restart.test.ts`
 * cover the real harness ordering and the close/reopen resume.
 */

const API = { conversationId: 1, callId: "reload-1" } as unknown as ToolExecutionApi;
const CONTEXT = {} as never;

interface FakePort {
  readonly port: HostReloadPort;
  applied(): number;
  validated(): number;
}

/** A port whose validations play the given answers in order (the last one repeats). */
function fakePort(validations: readonly HostReloadValidation[]): FakePort {
  let applied = 0;
  let validated = 0;
  const queue = [...validations];
  return {
    port: {
      validate: async () => {
        validated += 1;
        return queue.length > 1
          ? (queue.shift() as HostReloadValidation)
          : (queue[0] as HostReloadValidation);
      },
      apply: () => {
        applied += 1;
      },
    },
    applied: () => applied,
    validated: () => validated,
  };
}

type ReloadExtension = ReturnType<typeof createHostReload>["extension"];

function hooksOf(extension: ReloadExtension): Partial<GenerationHooks> {
  return extension.hooks?.[0]?.handlers as Partial<GenerationHooks>;
}

async function beforeRequest(extension: ReloadExtension, conversationId = 1): Promise<void> {
  await hooksOf(extension).beforeRequest?.(
    { messages: [] },
    { conversationId } as never,
    {} as never,
  );
}

async function afterTools(extension: ReloadExtension, conversationId = 1): Promise<void> {
  await hooksOf(extension).afterTools?.(0 as never, [], { conversationId } as never, {} as never);
}

function textOf(result: {
  output?: readonly { readonly type: string; readonly text?: string }[];
}): string {
  return (
    result.output?.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("") ?? ""
  );
}

test("a failing gate returns the diagnostics and never arms a restart", async () => {
  const fake = fakePort([
    { ok: false, diagnostics: "src/a.ts(2,7): error TS2322: Type 'number'." },
  ]);
  const reload = createHostReload(fake.port);
  const result = await reload.tool.execute({}, API, CONTEXT);
  assert.equal(result.isError, true);
  assert.match(textOf(result), /Type 'number'/);
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 0);
  // Nothing was armed, so the round end does not run the gate again.
  assert.equal(fake.validated(), 1);
});

test("a passing gate reports the reload and applies it once at the round end", async () => {
  const fake = fakePort([{ ok: true }]);
  const reload = createHostReload(fake.port);
  const result = await reload.tool.execute({}, API, CONTEXT);
  assert.equal(result.isError, undefined);
  assert.match(textOf(result), /reloads after this tool round/);
  // The request is armed, not applied mid-call: the hook applies it after the round.
  assert.equal(fake.applied(), 0);
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 1);
  // The round-end gate is a second validation of the code that is about to run.
  assert.equal(fake.validated(), 2);
  // A later round without a new request applies nothing.
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 1);
});

test("a round-end gate failure reports and does not restart", async () => {
  const fake = fakePort([
    { ok: true },
    { ok: false, diagnostics: "src/b.ts(1,1): error TS1005: ';' expected." },
  ]);
  const reported: unknown[] = [];
  const reload = createHostReload(fake.port, (error) => reported.push(error));
  await reload.tool.execute({}, API, CONTEXT);
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 0);
  assert.equal(reported.length, 1);
  assert.match(String(reported[0]), /round-end typecheck failed/);
});

test("another conversation's round does not consume the requesting round's reload", async () => {
  const fake = fakePort([{ ok: true }]);
  const reload = createHostReload(fake.port);
  await reload.tool.execute({}, API, CONTEXT);
  // A concurrent child conversation finishes its own round first: it must not apply.
  await afterTools(reload.extension, 2);
  assert.equal(fake.applied(), 0);
  // The requesting conversation's round end applies it.
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 1);
});

test("a request before the arming round finishes clears it", async () => {
  const fake = fakePort([{ ok: true }]);
  const reload = createHostReload(fake.port);
  await reload.tool.execute({}, API, CONTEXT);
  // The round was cut off (stopped, aborted): the next request of that conversation
  // must not fire the stale reload at an unrelated round end.
  await beforeRequest(reload.extension);
  await afterTools(reload.extension);
  assert.equal(fake.applied(), 0);
});

test("the tool is sequential and names itself for the child and plan lists", () => {
  const reload = createHostReload(fakePort([{ ok: true }]).port);
  assert.equal(reload.tool.name, RELOAD_HOST_TOOL_NAME);
  assert.equal(RELOAD_HOST_TOOL_NAME, "reload_host");
  assert.equal(reload.tool.executionMode, "sequential");
  assert.deepEqual(
    reload.extension.tools?.map((tool) => tool.name),
    [RELOAD_HOST_TOOL_NAME],
  );
  assert.equal(reload.extension.hooks?.length, 1);
});
