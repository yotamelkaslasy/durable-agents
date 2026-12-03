import assert from "node:assert/strict";
import { test } from "node:test";
import { createConfiguredLsp } from "@durable-agents/host-lsp";

import { bindLspWire } from "./lsp.js";

test("the lsp wire copies the one server's status", async () => {
  const lspStack = createConfiguredLsp({
    command: "vtsls",
    extensionToLanguage: { ".ts": "typescript" },
  });
  try {
    const surface = bindLspWire({ lspStack });
    assert.deepEqual(await surface.lspStatus(), {
      server: { command: "vtsls", state: "idle", workspaces: [] },
    });
  } finally {
    await lspStack.dispose();
  }
});

test("restart answers the refreshed status and the log is the one ring", async () => {
  const lspStack = createConfiguredLsp({
    command: "vtsls",
    extensionToLanguage: { ".ts": "typescript" },
  });
  try {
    const surface = bindLspWire({ lspStack });
    const restarted = await surface.lspRestart();
    assert.equal(restarted.server?.state, "idle");
    const log = await surface.lspLog();
    assert.ok(log.entries.some((entry) => entry.message === "restart requested"));
  } finally {
    await lspStack.dispose();
  }
});

test("a host with no backend answers a null server and an empty log", async () => {
  const lspStack = createConfiguredLsp(undefined);
  try {
    const surface = bindLspWire({ lspStack });
    assert.deepEqual(await surface.lspStatus(), { server: null });
    assert.deepEqual(await surface.lspWarm("/workspace"), { server: null });
    assert.deepEqual(await surface.lspRestart(), { server: null });
    assert.deepEqual(await surface.lspLog(), { entries: [] });
  } finally {
    await lspStack.dispose();
  }
});
