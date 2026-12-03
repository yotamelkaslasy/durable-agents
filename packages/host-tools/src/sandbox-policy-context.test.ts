import assert from "node:assert/strict";
import { test } from "node:test";
import type { SandboxMode } from "@durable-agents/contracts";
import {
  createPromptRegistry,
  renderContextSections,
  renderContextSnapshot,
} from "@durable-agents/host-system-prompt";
import {
  registerSandboxPolicyContext,
  SANDBOX_POLICY_CONTEXT_NAME,
  sandboxPolicyText,
} from "./sandbox-policy-context.js";

const CAVEAT =
  "File tools (read, write, edit) stay confined to the session workspace in every sandbox mode.";

test("the read-only policy points the model at the tools instead of a refusal", () => {
  const text = sandboxPolicyText("read-only", "/ws");
  assert.match(text, /^Current durable-agents file policy: read-only\./);
  assert.match(text, /cannot modify files in the standing mode/);
  assert.match(
    text,
    /try an available tool normally and follow any denial and escalation guidance/,
  );
  // The read-only text names no root: the mode itself carries the boundary.
  assert.doesNotMatch(text, /\/ws/);
  assert.equal(text.includes(CAVEAT), true);
});

test("workspace-write names the session root; a missing root still names the mode", () => {
  const text = sandboxPolicyText("workspace-write", "/ws/root");
  assert.match(text, /^Current durable-agents file policy: workspace-write\./);
  assert.match(text, /may modify files under the session workspace: "\/ws\/root"\./);
  assert.match(text, /Some platform temporary areas may also be writable\./);
  assert.equal(text.includes(CAVEAT), true);

  const rootless = sandboxPolicyText("workspace-write", undefined);
  assert.match(rootless, /may modify files under the session workspace\./);
  assert.doesNotMatch(rootless, /session workspace: /);

  const empty = sandboxPolicyText("workspace-write", "");
  assert.match(empty, /may modify files under the session workspace\./);
});

test("danger-full-access states the shell-only widening", () => {
  const text = sandboxPolicyText("danger-full-access", "/ws");
  assert.match(text, /^Current durable-agents file policy: danger-full-access\./);
  assert.match(text, /does not restrict file modifications by available operations/);
  // Deviation 5: the file tools keep the path boundary in every mode.
  assert.equal(text.includes(CAVEAT), true);
});

test("the registered context takes the SANDBOX_POLICY slot between working directory and Web surface", async () => {
  const registry = createPromptRegistry();
  registry.context({
    name: "working-directory:current",
    order: registry.getContextOrder("WORKING_DIRECTORY"),
    text: "Current working directory.",
  });
  registry.context({
    name: "web-surface:current",
    order: registry.getContextOrder("WEB_SURFACE"),
    text: "Current Web GUI URL.",
  });
  registerSandboxPolicyContext(registry, () => "workspace-write");
  const assembly = await registry.assemble({ sessionId: "s1", cwd: "/ws" });
  assert.deepEqual(
    assembly.contexts.map((context) => context.name),
    ["working-directory:current", SANDBOX_POLICY_CONTEXT_NAME, "web-surface:current"],
  );
  const sandbox = assembly.contexts.find((context) => context.name === SANDBOX_POLICY_CONTEXT_NAME);
  assert.ok(sandbox);
  assert.equal(sandbox.interpolate, false);
  assert.equal(sandbox.text, sandboxPolicyText("workspace-write", "/ws"));
  // The slot is upstream's numeric placement and sits between the two neighbours.
  assert.equal(
    registry.getContextOrder("SANDBOX_POLICY"),
    registry.getContextOrder("WORKING_DIRECTORY") + 10,
  );
});

test("the text provider reads the live default mode on every assembly", async () => {
  const registry = createPromptRegistry();
  let mode: SandboxMode = "read-only";
  registerSandboxPolicyContext(registry, () => mode);
  const first = renderContextSnapshot(await registry.assemble({ sessionId: "s1", cwd: "/ws" }));
  assert.match(first, /file policy: read-only/);

  mode = "danger-full-access";
  const second = renderContextSnapshot(await registry.assemble({ sessionId: "s1", cwd: "/ws" }));
  assert.match(second, /file policy: danger-full-access/);
  assert.doesNotMatch(second, /file policy: read-only/);
});

test("a workspace path containing brace syntax stays literal", async () => {
  const registry = createPromptRegistry();
  registerSandboxPolicyContext(registry, () => "workspace-write");
  const assembly = await registry.assemble({ sessionId: "s1", cwd: "/tmp/weird{dir}" });
  const sections = renderContextSections(assembly);
  assert.equal(
    sections.some((section) => section.text.includes('"/tmp/weird{dir}"')),
    true,
  );
  // Rendering the whole snapshot (which interpolates) does not throw either.
  assert.match(renderContextSnapshot(assembly), /weird\{dir\}/);
});

test("the registration returns a disposer that removes the context", async () => {
  const registry = createPromptRegistry();
  const dispose = registerSandboxPolicyContext(registry, () => "read-only");
  assert.equal((await registry.assemble({ sessionId: "s1" })).contexts.length, 1);
  dispose();
  assert.equal((await registry.assemble({ sessionId: "s1" })).contexts.length, 0);
});
