import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import { UnknownModelError } from "@durable-agents/host-session";
import { openHostSettings } from "./host-settings.js";
import { createOpenRouterModels, DEFAULT_OPENROUTER_MODEL_ID } from "./openrouter.js";
import { firstWorkspaceId, openTestHost } from "./testing/test-host.js";

async function temporaryRoot(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "da-pi-model-"));
  t.after(async () => {
    const target = resolve(root);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(basename(target).startsWith("da-pi-model-"));
    await rm(target, { recursive: true, force: true });
  });
  return root;
}

test("the upgraded OpenRouter catalog retains the product default and exposes the new thinking facts", () => {
  const { models } = createOpenRouterModels({ apiKey: "test-key" });
  const model = models.getModel("openrouter", DEFAULT_OPENROUTER_MODEL_ID);
  assert.ok(model);
  assert.equal(model.api, "anthropic-messages");
  assert.equal(model.contextWindow, 1_000_000);
  assert.equal(model.maxTokens, 128_000);
  assert.ok(getSupportedThinkingLevels(model).includes("off"));

  const alias = models.getModel("openrouter", "~google/gemini-flash-latest");
  assert.ok(alias);
  assert.deepEqual(getSupportedThinkingLevels(alias), ["low", "medium", "high", "xhigh"]);
  const sol = models.getModel("openrouter", "openai/gpt-6.2-sol");
  assert.ok(sol);
  assert.equal(getSupportedThinkingLevels(sol).includes("off"), false);
  assert.equal(models.getModel("openrouter", "bytedance-seed/seed-1.6"), undefined);
});

test("an obsolete saved default migrates once while preserving other settings and unknown keys", async (t) => {
  const dataDir = await temporaryRoot(t);
  await openHostSettings({
    dataDir,
    env: {},
    fallbackModelId: "retired-model",
    isKnownModel: (id) => id === "retired-model",
  });
  const file = join(dataDir, "settings.json");
  const original: Record<string, unknown> = JSON.parse(await readFile(file, "utf8"));
  original.future = { retained: true };
  await writeFile(file, JSON.stringify(original));
  const migrations: Array<{ from: string; to: string }> = [];
  const options = {
    dataDir,
    env: {},
    fallbackModelId: "runtime-model",
    isKnownModel: (id: string) => id === "runtime-model",
    onModelMigrated: (from: string, to: string) => migrations.push({ from, to }),
  };
  const migrated = await openHostSettings(options);
  assert.equal(migrated.current().general.defaultModel, "runtime-model");
  assert.deepEqual(migrations, [{ from: "retired-model", to: "runtime-model" }]);
  const bytes = await readFile(file, "utf8");
  const after: Record<string, unknown> = JSON.parse(bytes);
  const expected = structuredClone(original);
  const general = expected.general;
  assert.ok(general !== null && typeof general === "object" && !Array.isArray(general));
  expected.general = { ...general, defaultModel: "runtime-model" };
  assert.deepEqual(after, expected);
  await openHostSettings(options);
  assert.equal(await readFile(file, "utf8"), bytes);
  assert.equal(migrations.length, 1);
});

test("an unknown first seed and an unknown saved fallback refuse without publishing a replacement", async (t) => {
  const dataDir = await temporaryRoot(t);
  const file = join(dataDir, "settings.json");
  await assert.rejects(
    () =>
      openHostSettings({ dataDir, env: {}, fallbackModelId: "missing", isKnownModel: () => false }),
    UnknownModelError,
  );
  await assert.rejects(() => access(file), { code: "ENOENT" });
  await openHostSettings({
    dataDir,
    env: {},
    fallbackModelId: "retired-model",
    isKnownModel: (id) => id === "retired-model",
  });
  const bytes = await readFile(file, "utf8");
  let migrations = 0;
  await assert.rejects(
    () =>
      openHostSettings({
        dataDir,
        env: {},
        fallbackModelId: "missing-runtime",
        isKnownModel: () => false,
        onModelMigrated: () => {
          migrations += 1;
        },
      }),
    UnknownModelError,
  );
  assert.equal(await readFile(file, "utf8"), bytes);
  assert.equal(migrations, 0);
});

test("saved-default migration does not substitute an unavailable ordinary-session route", async (t) => {
  const root = await temporaryRoot(t);
  const dataDir = join(root, "data");
  const workspace = join(root, "workspace");
  await mkdir(workspace);
  const first = await openTestHost({
    dataDir,
    workspace,
    extraModels: [{ id: "retired-model", name: "Retired" }],
  });
  let id: string;
  try {
    id = await first.createSession(await firstWorkspaceId(first));
    await first.setModel(id, "retired-model");
    await first.updateSettings({ general: { defaultModel: "retired-model" } });
  } finally {
    await first.close();
  }
  const warnings: string[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => warnings.push(args.map(String).join(" ")));
  let requests = 0;
  const reopened = await openTestHost({
    dataDir,
    workspace,
    onRequest: () => {
      requests += 1;
    },
  });
  try {
    assert.equal((await reopened.readSettings()).settings.general.defaultModel, "mock-1");
    assert.equal(warnings.filter((text) => text.includes("settings default model")).length, 1);
    assert.deepEqual(await reopened.sessionModel(id), {
      provider: "mock",
      modelId: "retired-model",
    });
    const next = await reopened.createSession(await firstWorkspaceId(reopened));
    assert.equal((await reopened.sessionModel(next))?.modelId, "mock-1");
    await assert.rejects(() => reopened.setModel(id, "missing-model"), UnknownModelError);
    const receipt = await reopened.submitSession(id, "do not replace my model", "missing-route");
    assert.equal(receipt.status, "unanswered");
    assert.equal(receipt.reason, "no_model");
    assert.equal(requests, 0);
    assert.equal((await reopened.sessionModel(id))?.modelId, "retired-model");
  } finally {
    await reopened.close();
  }
});
