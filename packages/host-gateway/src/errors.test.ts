import assert from "node:assert/strict";
import { test } from "node:test";
import { ChordError, PluginError } from "@earendil-works/chord";
import { SCHEDULE_ERROR_CODES, ScheduleError } from "@durable-agents/host-schedule";
import { LspError } from "@durable-agents/host-lsp";
import { RecoveredInputError, StorageRecoveryCorruptError } from "@durable-agents/host-session";
import { runtimeStale, runtimeUnavailable, withHostWords } from "./errors.js";

test("generation failures remain typed transient host faults, not input refusals", () => {
  for (const [error, reason] of [
    [runtimeUnavailable(), "HOST_RUNTIME_UNAVAILABLE"],
    [runtimeStale(), "HOST_RUNTIME_STALE"],
  ] as const) {
    assert.ok(error instanceof ChordError);
    assert.equal(error.code, "unavailable");
    assert.deepEqual(error.details, { reason });
  }
});

test("recovery draft refusals and corrupt storage remain separate typed boundaries", async () => {
  for (const code of [
    "RECOVERED_INPUT_NOT_FOUND",
    "RECOVERED_INPUT_NOT_ELIGIBLE",
    "RECOVERED_INPUT_CURSOR_INVALID",
  ] as const) {
    const error = new RecoveredInputError(code, "archive.id");
    await assert.rejects(
      () =>
        withHostWords(async () => {
          throw error;
        }),
      (mapped: unknown) =>
        mapped instanceof PluginError && mapped.code === code && mapped.message === error.message,
    );
  }
  const corruption = new StorageRecoveryCorruptError("archive.id");
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw corruption;
      }),
    (mapped: unknown) => {
      assert.ok(mapped instanceof ChordError);
      assert.equal(mapped.code, "unavailable");
      assert.deepEqual(mapped.details, { reason: "STORAGE_RECOVERY_CORRUPT" });
      assert.equal(mapped.message, corruption.message);
      return true;
    },
  );
});

const userRefusals = new Set([
  "SCHEDULE_CREATION_CONFLICT",
  "SCHEDULE_INVALID_TIMING",
  "SCHEDULE_INVALID_TARGET",
  "SCHEDULE_INVALID_STATE",
  "SCHEDULE_NOT_FOUND",
  "SCHEDULE_TARGET_ARCHIVED",
]);

for (const code of SCHEDULE_ERROR_CODES) {
  test(`the gateway preserves ${code} without mislabelling a host fault`, async () => {
    const source = new ScheduleError(`task task-1: ${code}`, code);
    await assert.rejects(
      () =>
        withHostWords(async () => {
          throw source;
        }),
      (error: unknown) => {
        if (userRefusals.has(code)) {
          // Chord v2 keeps its own closed codes on the wire: an app refusal crosses as a
          // plugin error with its own stable code and the host's words.
          assert.ok(error instanceof PluginError);
          assert.equal(error.code, code);
          assert.equal(error.message, source.message);
        } else {
          assert.ok(error instanceof ChordError);
          assert.equal(error.code, "unavailable");
          assert.equal(error.reason, undefined);
          assert.deepEqual(error.details, { reason: code });
          assert.equal(error.message, source.message);
        }
        return true;
      },
    );
  });
}

test("the gateway maps the store's hard-delete refusal with its code and words", async () => {
  const source = Object.assign(
    new Error('cannot delete session "session-1": session "session-2" still writes documents 7'),
    { name: "SessionDeleteBlockedError", code: "SESSION_DELETE_BLOCKED" },
  );
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw source;
      }),
    (error: unknown) => {
      assert.ok(error instanceof PluginError);
      assert.equal(error.code, "SESSION_DELETE_BLOCKED");
      assert.equal(error.message, source.message);
      return true;
    },
  );
});

test("a settings refusal carrying settings_invalid is page input", async () => {
  // The gateway cannot import the app's SettingsError class; the stable details code is
  // the match, so a structural error with that code is enough.
  const source = Object.assign(new Error("settings.lsp.servers is no longer accepted"), {
    details: { code: "settings_invalid" },
  });
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw source;
      }),
    (error: unknown) => {
      assert.ok(error instanceof PluginError);
      assert.equal(error.code, "input");
      assert.equal(error.message, source.message);
      return true;
    },
  );
});

test("an invalid lsp workspace is page input while another lsp failure stays a host fault", async () => {
  const workspace = new LspError(
    'workspace root "/nope" cannot be warmed',
    "LSP_INVALID_WORKSPACE",
  );
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw workspace;
      }),
    (error: unknown) => {
      assert.ok(error instanceof PluginError);
      assert.equal(error.code, "input");
      assert.equal(error.message, workspace.message);
      return true;
    },
  );
  const unavailable = new LspError("no language server is configured", "LSP_UNAVAILABLE");
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw unavailable;
      }),
    (error: unknown) => error === unavailable,
  );
});

test("the gateway still returns accepted values and propagates an unrelated host fault", async () => {
  assert.equal(await withHostWords(async () => "accepted"), "accepted");
  const source = new Error("storage failed");
  await assert.rejects(
    () =>
      withHostWords(async () => {
        throw source;
      }),
    (error: unknown) => error === source,
  );
});
