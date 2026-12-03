import assert from "node:assert/strict";
import { test } from "node:test";
import { createPromptRegistry, renderContextSections } from "@durable-agents/host-system-prompt";
import {
  permissionPresetText,
  permissionSwitchNotice,
  PermissionPresetMirror,
  registerPermissionPresetContext,
  PERMISSION_PRESET_CONTEXT_NAME,
} from "./permission-preset-context.js";

test("each preset sentence states that preset's consequence", () => {
  assert.equal(
    permissionPresetText("read-only"),
    "This session's permission preset is read-only: write, edit, shell commands and terminal " +
      "control are refused. Do not ask for an approval this preset will not grant.",
  );
  assert.equal(
    permissionPresetText("ask"),
    "This session's permission preset is ask: write, edit, shell commands and terminal control " +
      "wait for the reader. A denial refuses that call; do not retry it another way.",
  );
  assert.equal(
    permissionPresetText("auto"),
    "This session's permission preset is auto: write, edit, shell commands and terminal control " +
      "run without asking.",
  );
  assert.equal(
    permissionSwitchNotice("auto", "read-only"),
    'The user changed the permission preset from "Auto" to "Read-only".',
  );
});

test("the context reads the mirror, then the default, and is empty without a session", async () => {
  const prompt = createPromptRegistry();
  const mirror = new PermissionPresetMirror();
  mirror.set("session-1", "ask");
  registerPermissionPresetContext(prompt, mirror, () => "auto");
  const assembly = await prompt.assemble({ sessionId: "session-1", cwd: "/ws" });
  const sections = renderContextSections(assembly);
  assert.equal(sections.length, 1);
  assert.equal(sections[0]?.name, PERMISSION_PRESET_CONTEXT_NAME);
  assert.match(sections[0]?.text ?? "", /permission preset is ask/);

  const fallback = await prompt.assemble({ sessionId: "other", cwd: "/ws" });
  assert.match(renderContextSections(fallback)[0]?.text ?? "", /permission preset is auto/);

  const empty = await prompt.assemble({ sessionId: "", cwd: "/ws" });
  assert.equal(renderContextSections(empty).length, 0);
});
