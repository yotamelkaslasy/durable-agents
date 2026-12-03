import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPromptRegistry,
  renderContextSections,
  renderContextSnapshot,
} from "@durable-agents/host-system-prompt";
import { registerWorkingDirectoryContext } from "./working-directory.js";
import { registerWebSurfaceContext, WEB_SURFACE_CONTEXT_NAME } from "./web-surface.js";

test("the Web GUI URL is a runtime context under the exact supersession preamble", async () => {
  const registry = createPromptRegistry();
  registerWebSurfaceContext(registry, "http://127.0.0.1:3000");
  const assembly = await registry.assemble({ sessionId: "s1" });
  assert.deepEqual(renderContextSections(assembly), [
    {
      name: WEB_SURFACE_CONTEXT_NAME,
      text: 'Current durable-agents Web GUI URL: "http://127.0.0.1:3000".',
    },
  ]);
  assert.equal(
    renderContextSnapshot(assembly),
    'Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\nCurrent durable-agents Web GUI URL: "http://127.0.0.1:3000".',
  );
});

test("the Web GUI URL context sorts after the working directory", async () => {
  const registry = createPromptRegistry();
  registerWebSurfaceContext(registry, "https://gui.test:4100");
  registerWorkingDirectoryContext(registry);
  const assembly = await registry.assemble({ sessionId: "s1", cwd: "/ws" });
  assert.deepEqual(
    renderContextSections(assembly).map((section) => section.name),
    ["working-directory:current", WEB_SURFACE_CONTEXT_NAME],
  );
});

test("the Web GUI URL context rejects an empty value and keeps a literal URL", async () => {
  const registry = createPromptRegistry();
  assert.throws(() => registerWebSurfaceContext(registry, "  "), /must be a non-empty string/);
  registerWebSurfaceContext(registry, "https://gui.test:4100/{{x}}");
  const assembly = await registry.assemble({ sessionId: "s1" });
  assert.deepEqual(renderContextSections(assembly), [
    {
      name: WEB_SURFACE_CONTEXT_NAME,
      text: 'Current durable-agents Web GUI URL: "https://gui.test:4100/{{x}}".',
    },
  ]);
});

test("no configured URL contributes no fact and never reads a connection", async () => {
  const registry = createPromptRegistry();
  registerWebSurfaceContext(registry, undefined);

  const assembly = await registry.assemble({ sessionId: "s1" });
  assert.deepEqual(renderContextSections(assembly), []);
  assert.equal(renderContextSnapshot(assembly), "");
});
