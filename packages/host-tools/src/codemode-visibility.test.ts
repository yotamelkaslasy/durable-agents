import assert from "node:assert/strict";
import { test } from "node:test";
import type { PromptInput, PromptSection, ToolRegistration } from "@earendil-works/pi-durable";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import { withCodeModeVisibility } from "./codemode-visibility.js";

const codemode: ToolRegistration = {
  name: CODEMODE_TOOL_NAME,
  description: "Run code.",
  parameters: {},
  async execute() {
    return { output: [] };
  },
};

/** Stored selections and script-callable tools deliberately disagree with the direct offer. */
function promptInput(offered: boolean): PromptInput {
  return {
    agent: {
      tools: offered ? [codemode] : [],
      callable: offered ? [] : [codemode],
    },
    read: {
      doc: () => ({ tools: offered ? { remove: [CODEMODE_TOOL_NAME] } : [CODEMODE_TOOL_NAME] }),
    },
  } as unknown as PromptInput;
}

const context = {} as Parameters<PromptSection["render"]>[1];

test("no direct Code Mode offer hides the SDK without invoking its renderer", () => {
  let calls = 0;
  const wrapped = withCodeModeVisibility({
    key: "codemode",
    render() {
      calls++;
      throw new Error("a hidden renderer must not run");
    },
  });
  assert.equal(wrapped.render(promptInput(false), context), undefined);
  assert.equal(calls, 0);
});

test("visibility preserves section metadata, including non-default tagging", () => {
  const metadata = { owner: "provider" };
  const section = {
    key: "codemode",
    tag: false,
    metadata,
    render: () => "SDK",
  };
  const wrapped = withCodeModeVisibility(section);
  assert.deepEqual(
    Object.entries(wrapped).filter(([key]) => key !== "render"),
    Object.entries(section).filter(([key]) => key !== "render"),
  );
  assert.equal(Reflect.get(wrapped, "metadata"), metadata);
});

test("an offered synchronous render preserves its result and input/context identities", () => {
  const input = promptInput(true);
  let calls = 0;
  const wrapped = withCodeModeVisibility({
    key: "codemode",
    render(actualInput, actualContext) {
      calls++;
      assert.equal(actualInput, input);
      assert.equal(actualContext, context);
      return "provider SDK";
    },
  });
  assert.equal(wrapped.render(input, context), "provider SDK");
  assert.equal(calls, 1);
});

test("an offered asynchronous render returns the original promise unchanged", async () => {
  const input = promptInput(true);
  const result = Promise.resolve("async provider SDK");
  const wrapped = withCodeModeVisibility({
    key: "codemode",
    render(actualInput, actualContext) {
      assert.equal(actualInput, input);
      assert.equal(actualContext, context);
      return result;
    },
  });
  assert.equal(wrapped.render(input, context), result);
  assert.equal(await result, "async provider SDK");
});

test("an offered undefined result remains synchronous and undefined", () => {
  const input = promptInput(true);
  let calls = 0;
  const wrapped = withCodeModeVisibility({
    key: "codemode",
    render(actualInput, actualContext) {
      calls++;
      assert.equal(actualInput, input);
      assert.equal(actualContext, context);
      return undefined;
    },
  });
  assert.equal(wrapped.render(input, context), undefined);
  assert.equal(calls, 1);
});
