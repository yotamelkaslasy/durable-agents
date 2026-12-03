/** Isolated old-SDK capture, owned by the package that declares the Pi dependencies. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as context, awaitWithContext } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { Harness, createRegistry, defineExtension, defineTool } from "@earendil-works/pi-durable";
import {
  SessionJournalStorage,
  sessionStorageConfig,
  journalPath,
} from "@durable-agents/host-storage";
import { createMockModels, MOCK_MODEL_ID, MOCK_PROVIDER_ID } from "./mock-models.js";

const backendRequire = createRequire(import.meta.url);
const durableManifest = backendRequire.resolve("@earendil-works/pi-durable/package.json");

export const CAPTURE_VERSION = "1.5.2";
export const CAPTURE_COMMAND = "vpx scripts/pi-upgrade-capture-1-5-2.ts";

export function assertCaptureVersion(version: string): void {
  if (version !== CAPTURE_VERSION) {
    throw new Error(
      `pi-upgrade-capture: pi-durable version ${version}; requires ${CAPTURE_VERSION}`,
    );
  }
}

export function assertCaptureArguments(args: readonly string[]): void {
  if (args.length !== 0) {
    throw new Error(
      "pi-upgrade-capture: no arguments accepted; input is isolated and output is the committed fixture only",
    );
  }
}

export async function captureOldFixture(): Promise<object> {
  const manifest = JSON.parse(await readFile(durableManifest, "utf8")) as { version: string };
  assertCaptureVersion(manifest.version);
  const directory = await mkdtemp(join(tmpdir(), "da-pi-152-capture-"));
  const config = { ...sessionStorageConfig(directory), compression: "none" as const };
  const storage = await SessionJournalStorage.open(config, context);
  const registry = createRegistry();
  let entered!: () => void;
  const executing = new Promise<void>((done) => {
    entered = done;
  });
  let effects = 0;
  const reports: unknown[] = [];
  const tool = defineTool({
    name: "compatibility_unsafe_effect",
    description: "An in-memory effect, captured after durable unsafe intent",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    replay: "unsafe",
    async execute(_args, _api, invocation) {
      effects += 1;
      entered();
      await awaitWithContext(new Promise<never>(() => {}), invocation);
      return {};
    },
  });
  const extension = defineExtension({ name: "pi-152-compatibility", tools: [tool] });
  registry.install(extension);
  const runtime = await Harness.open(
    storage,
    {
      models: createMockModels({
        reply: () =>
          fauxAssistantMessage([fauxToolCall(tool.name, {}, { id: "old-unsafe-call" })], {
            stopReason: "toolUse",
          }),
      }).models,
      registry,
      now: () => 1_700_000_000_000,
      onReport: ({ error }) => reports.push(error),
      conversationCreated: (_tx, conversation) => {
        storage.registerConversation(conversation.id, { cwd: "/fixture/pi-upgrade" });
      },
    },
    context,
  );
  try {
    const root = await runtime.root(context, {
      agent: { model: { provider: MOCK_PROVIDER_ID, modelId: MOCK_MODEL_ID } },
    });
    const submission = await root.submit(
      {
        type: "input",
        content: "Capture old unsafe intent",
        requestId: "old-152-request",
      },
      context,
    );
    await Promise.race([
      executing,
      submission.wait(context).then((result) => {
        throw new Error(`No tool execute: ${JSON.stringify(result)}`);
      }),
    ]);
    await storage.flush();
    assert.equal(effects, 1);
    assert.deepEqual(reports, []);
    const sessionId = storage.sessionIdFor(root.id);
    assert.ok(sessionId);
    const records = (
      await readFile(journalPath(config.root, "/fixture/pi-upgrade", sessionId, "none"), "utf8")
    )
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
    return {
      provenance: {
        package: "@earendil-works/pi-durable",
        version: manifest.version,
        command: CAPTURE_COMMAND,
        method:
          "Real Harness commits through SessionJournalStorage; snapshot while unsafe execute is live, before close",
        isolated: true,
        provider: "local faux provider; no network or credentials",
        effectsBeforeCapture: effects,
      },
      conversationId: root.id,
      submissionId: submission.id,
      sessionId,
      records,
    };
  } finally {
    await runtime.close(context);
    registry.uninstall(extension);
    assert.equal(registry.snapshot().extension(extension.name), undefined);
    const target = resolve(directory);
    assert.equal(dirname(target), resolve(tmpdir()));
    assert.ok(basename(target).startsWith("da-pi-152-capture-"));
    await rm(target, { recursive: true, force: true });
  }
}
