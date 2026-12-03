import assert from "node:assert/strict";
import { test } from "node:test";
import type { Extension, PromptInput } from "@earendil-works/pi-durable";
import {
  createPromptExtension,
  createPromptRegistry,
  createRequiredContextGuardExtension,
  renderPrompt,
  type RequiredContextPort,
} from "./index.js";

function promptInput(
  conversationId: number,
  cwd: string,
  toolNames: readonly string[],
  model?: { readonly provider: string; readonly modelId: string },
): PromptInput {
  return {
    conversationId: conversationId as unknown as PromptInput["conversationId"],
    agent: {
      cwd,
      tools: toolNames.map((name) => ({ name })),
      ...(model === undefined ? {} : { model }),
    },
  } as unknown as PromptInput;
}

/** Render every Pi section of an extension with the same input object, as Pi does for one request. */
async function renderAll(
  extension: Extension,
  input: PromptInput,
): Promise<(string | undefined)[]> {
  const rendered: (string | undefined)[] = [];
  for (const section of extension.sections ?? []) {
    rendered.push(await section.render(input, {} as never));
  }
  return rendered;
}

function joined(rendered: readonly (string | undefined)[]): string {
  return rendered.filter((text): text is string => text !== undefined).join("\n\n");
}

test("the carrier exposes one untagged section per contribution, and the model text equals renderPrompt", async () => {
  const registry = createPromptRegistry();
  registry.variable("cwd", () => "/ws");
  registry.section({ name: "zeta", order: 900, text: "zeta" });
  registry.section({ name: "first", order: 100, text: "first" });
  registry.section({ name: "cwd", order: 500, text: "cwd={{cwd}}" });
  registry.section({ name: "literal", order: 500, text: "{{cwd}}", interpolate: false });
  registry.section({ name: "empty", order: 600, text: "" });
  registry.section({
    name: "file-reference-guidance",
    order: 900,
    text: (assemblyInput) => `tools=${assemblyInput.toolNames?.join(",") ?? ""}`,
  });
  const extension = createPromptExtension(registry);
  assert.equal(extension.name, "prompt-contributions");
  assert.deepEqual(
    extension.sections?.map((section) => section.key),
    ["first", "cwd", "literal", "empty", "file-reference-guidance", "zeta"],
  );
  assert.deepEqual(
    extension.sections?.map((section) => section.tag),
    [false, false, false, false, false, false],
  );

  const input = promptInput(7, "/ws", ["read", "write"]);
  const rendered = await renderAll(extension, input);
  assert.deepEqual(rendered, [
    "first",
    "cwd=/ws",
    "{{cwd}}",
    undefined,
    "tools=read,write",
    "zeta",
  ]);
  const assembly = await registry.assemble({
    sessionId: "7",
    cwd: "/ws",
    toolNames: ["read", "write"],
  });
  assert.equal(joined(rendered), renderPrompt(assembly));
});

test("the carrier passes the request agent's model into the assembly for the persona variable", async () => {
  const registry = createPromptRegistry();
  registry.variable("model", (assemblyInput) => assemblyInput.model?.modelId);
  registry.section({
    name: "deployment-persona-prefix",
    order: 0,
    text: "You are a coding agent powered by the {{model}} model.",
  });
  const extension = createPromptExtension(registry);
  const input = promptInput(3, "/ws", ["read"], {
    provider: "openrouter",
    modelId: "acme/coder-1",
  });
  assert.deepEqual(await renderAll(extension, input), [
    "You are a coding agent powered by the acme/coder-1 model.",
  ]);
});

test("one assembly is shared per PromptInput across every Pi section render", async () => {
  const registry = createPromptRegistry();
  const seen: string[] = [];
  registry.section({
    name: "a",
    order: 100,
    text: (assemblyInput) => {
      seen.push("a:" + assemblyInput.sessionId);
      return "a";
    },
  });
  registry.section({
    name: "b",
    order: 200,
    text: (assemblyInput) => {
      seen.push("b:" + assemblyInput.sessionId);
      return "b";
    },
  });
  const extension = createPromptExtension(registry);
  const input = promptInput(11, "/ws", []);
  await renderAll(extension, input);
  await renderAll(extension, input);
  assert.deepEqual(seen, ["a:11", "b:11"]);
  await renderAll(extension, promptInput(12, "/ws", []));
  assert.deepEqual(seen, ["a:11", "b:11", "a:12", "b:12"]);
});

test("empty contributions render away and a disposed contribution leaves the prompt", async () => {
  const registry = createPromptRegistry();
  registry.section({ name: "empty", order: 100, text: "" });
  registry.section({ name: "provider-empty", order: 200, text: () => "" });
  const dispose = registry.section({ name: "later", order: 300, text: "shown" });
  const extension = createPromptExtension(registry);
  assert.deepEqual(await renderAll(extension, promptInput(1, "/ws", [])), [
    undefined,
    undefined,
    "shown",
  ]);
  dispose();
  assert.deepEqual(await renderAll(extension, promptInput(2, "/ws", [])), [
    undefined,
    undefined,
    undefined,
  ]);
});

test("the Pi section list is fixed at creation: a later registration is not carried", async () => {
  const registry = createPromptRegistry();
  registry.section({ name: "early", order: 100, text: "early" });
  const extension = createPromptExtension(registry);
  registry.section({ name: "late", order: 200, text: "late" });
  assert.deepEqual(
    extension.sections?.map((section) => section.key),
    ["early"],
  );
});

test("a complete contribution is the whole model-visible prompt through the carrier", async () => {
  const registry = createPromptRegistry();
  registry.section({ name: "first", order: 100, text: "first" });
  registry.section({ name: "whole", order: 900, text: "whole", complete: true });
  const extension = createPromptExtension(registry);
  const rendered = await renderAll(extension, promptInput(1, "/ws", []));
  assert.deepEqual(rendered, [undefined, "whole"]);
  assert.equal(joined(rendered), "whole");
});

test("strict interpolation throws from a Pi render instead of emitting a bad prompt", async () => {
  const registry = createPromptRegistry();
  registry.section({ name: "bad", order: 100, text: "{{missing}}" });
  const extension = createPromptExtension(registry);
  await assert.rejects(
    async () => renderAll(extension, promptInput(1, "/ws", [])),
    /unknown prompt variable "\{\{missing\}\}" in section "bad"/,
  );
});

test("createPromptExtension rejects a registry it did not create", () => {
  const foreign = {
    section: () => () => undefined,
    context: () => () => undefined,
    variable: () => () => undefined,
    suppressContexts: () => () => undefined,
    getSectionOrder: () => 900,
    getContextOrder: () => 100,
    assemble: async () => ({ sections: [], contexts: [], variables: {} }),
    refreshContext: (assembly: never) => assembly,
  };
  assert.throws(
    () => createPromptExtension(foreign as never),
    /createPromptExtension\(\) requires a registry created by createPromptRegistry\(\)/,
  );
});

/** The hook handler shape the extension installs, narrowed for a direct unit call. */
type BeforeRequestHandler = (
  request: { readonly messages: readonly { readonly role: string; readonly content: unknown }[] },
  api: { readonly conversationId: number | string },
) => Promise<
  { readonly messages: readonly { readonly role: string; readonly content: unknown }[] } | undefined
>;

function beforeRequestOf(extension: Extension): BeforeRequestHandler {
  const handler = extension.hooks?.[0]?.handlers as
    | { beforeRequest?: BeforeRequestHandler }
    | undefined;
  assert.ok(handler?.beforeRequest);
  return handler.beforeRequest;
}

function userMessage(text: string): {
  role: "user";
  content: readonly { type: "text"; text: string }[];
} {
  return { role: "user", content: [{ type: "text", text }] };
}

function portOf(texts: readonly string[], seen?: string[]): RequiredContextPort {
  return {
    async requiredUserMessages(sessionId) {
      seen?.push(sessionId);
      return texts;
    },
  };
}

test("the guard appends required user messages missing from the request attempt", async () => {
  const extension = createRequiredContextGuardExtension(portOf(["required text"]));
  assert.equal(extension.name, "required-context-guard");
  const handler = beforeRequestOf(extension);
  const request = { messages: [userMessage("hello")] };
  const result = await handler(request, { conversationId: 42 });
  assert.ok(result);
  assert.equal(result.messages.length, 2);
  assert.deepEqual(result.messages[1]?.content, [{ type: "text", text: "required text" }]);
  assert.equal(result.messages[1]?.role, "user");
});

test("the guard is idempotent per attempt and maps the request's conversation id", async () => {
  const seen: string[] = [];
  const extension = createRequiredContextGuardExtension(portOf(["required text"], seen));
  const handler = beforeRequestOf(extension);
  assert.equal(
    await handler({ messages: [userMessage("required text")] }, { conversationId: 42 }),
    undefined,
  );
  // A string-content user message carries the same exact text.
  assert.equal(
    await handler(
      { messages: [{ role: "user", content: "required text" }] },
      { conversationId: 42 },
    ),
    undefined,
  );
  // A non-user role with the same text is not the required user message.
  const system = { role: "system", content: [{ type: "text", text: "required text" }] };
  const injected = await handler({ messages: [system] }, { conversationId: 42 });
  assert.ok(injected);
  assert.equal(injected.messages.length, 2);
  // Text parts joined as the model reads them.
  assert.equal(
    await handler(
      {
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "required " },
              { type: "text", text: "text" },
            ],
          },
        ],
      },
      { conversationId: 42 },
    ),
    undefined,
  );
  assert.deepEqual(seen, ["42", "42", "42", "42"]);
});

test("the guard appends only the missing required messages, in port order", async () => {
  const extension = createRequiredContextGuardExtension(portOf(["first", "second", "third"]));
  const handler = beforeRequestOf(extension);
  const result = await handler({ messages: [userMessage("second")] }, { conversationId: 1 });
  assert.ok(result);
  assert.deepEqual(
    result.messages.map((message) => (message.content as { text: string }[])[0]?.text),
    ["second", "first", "third"],
  );
});

test("the guard ignores empty port entries", async () => {
  const extension = createRequiredContextGuardExtension(portOf(["", "required text"]));
  const handler = beforeRequestOf(extension);
  const result = await handler({ messages: [] }, { conversationId: 1 });
  assert.ok(result);
  assert.equal(result.messages.length, 1);
});

test("the guard leaves the request untouched when the port reports nothing", async () => {
  const extension = createRequiredContextGuardExtension(portOf([]));
  const handler = beforeRequestOf(extension);
  assert.equal(
    await handler({ messages: [userMessage("hello")] }, { conversationId: 1 }),
    undefined,
  );
});

test("a failing required-context read fails the request attempt", async () => {
  const extension = createRequiredContextGuardExtension({
    async requiredUserMessages() {
      throw new Error("required-context read failed");
    },
  });
  const handler = beforeRequestOf(extension);
  await assert.rejects(
    handler({ messages: [] }, { conversationId: 1 }),
    /required-context read failed/,
  );
});
