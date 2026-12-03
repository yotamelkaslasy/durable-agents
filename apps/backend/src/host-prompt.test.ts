import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_MODE_INSTRUCTION, PlanModePolicyMirror } from "@durable-agents/host-plan";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import { registerHostPromptContent } from "./host-prompt.js";

/**
 * The app-owned prompt content, over the registry the host owns. The plan policy is the
 * derived section DSR-D4 introduces: its text is `host-plan`'s constant and its presence
 * is the provider's projection, so an off session contributes nothing.
 */

function registryWithPlan(): {
  readonly prompt: ReturnType<typeof createPromptRegistry>;
  readonly mirror: PlanModePolicyMirror;
} {
  const prompt = createPromptRegistry();
  const mirror = new PlanModePolicyMirror();
  registerHostPromptContent(prompt, "http://127.0.0.1:3080", mirror);
  return { prompt, mirror };
}

test("the plan-policy section renders the package's policy text only while the projection says on", async () => {
  const { prompt, mirror } = registryWithPlan();
  mirror.set("session-on", true);

  const on = await prompt.assemble({ sessionId: "session-on", toolNames: [] });
  const planSection = on.sections.find((section) => section.name === "plan-policy");
  assert.equal(planSection?.text, PLAN_MODE_INSTRUCTION);

  const off = await prompt.assemble({ sessionId: "session-off", toolNames: [] });
  assert.equal(off.sections.find((section) => section.name === "plan-policy")?.text, "");

  // The slot sits between the deployment persona and the Web surface.
  const names = on.sections.map((section) => section.name);
  assert.equal(names.indexOf("deployment-persona-prefix") < names.indexOf("plan-policy"), true);
  assert.equal(names.indexOf("plan-policy") < names.indexOf("app-web-surface"), true);
});

test("the projection is live: a switch after registration reaches the next assembly", async () => {
  const { prompt, mirror } = registryWithPlan();
  const before = await prompt.assemble({ sessionId: "session-1", toolNames: [] });
  assert.equal(before.sections.find((section) => section.name === "plan-policy")?.text, "");
  mirror.set("session-1", true);
  const after = await prompt.assemble({ sessionId: "session-1", toolNames: [] });
  assert.equal(
    after.sections.find((section) => section.name === "plan-policy")?.text,
    PLAN_MODE_INSTRUCTION,
  );
});
