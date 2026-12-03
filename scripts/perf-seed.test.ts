import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { conversationId } from "../packages/host-session/src/index.js";
import { SessionJournalStorage } from "../packages/host-storage/src/session-journal.js";
import { sessionStorageConfig } from "../packages/host-storage/src/session-config.js";
import { openTestHost } from "../apps/backend/src/testing/test-host.js";
import { createFeedMeasurements } from "../apps/backend/src/view/feed-measurement.js";
import { BROWSER_FIXTURES, fixtureEntries, turnPrompt, turnReply } from "./perf-fixtures.js";
import { PerfError } from "./perf-report.js";
import {
  finalSeededAnswer,
  fixtureHostOptions,
  prepareFixture,
  scriptedFixtureReply,
} from "./perf-seed.js";

const backendRequire = createRequire(new URL("../apps/backend/package.json", import.meta.url));
const { BACKGROUND_CONTEXT } = (await import(
  new URL(
    "./dist/context/index.js",
    pathToFileURL(backendRequire.resolve("@earendil-works/chord/package.json")),
  ).href
)) as { BACKGROUND_CONTEXT: Parameters<typeof SessionJournalStorage.open>[1] };

async function ownedRoot(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), "da-perf-seed-test-")));
}
function signal(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("seed test deadline 30000ms")), 30_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

for (const fixtureId of BROWSER_FIXTURES) {
  test(`${fixtureId}: real bootstrap preserves documents and seeds exact ordinal-normalized content`, async () => {
    const root = await ownedRoot();
    try {
      const fixture = await prepareFixture(root, fixtureId);
      const expected = fixtureEntries(fixtureId);
      assert.equal(fixture.initialEntries, expected.length);
      assert.match(fixture.sessionId, /^session-[0-9a-f-]{36}$/);
      assert.equal(
        Object.values(fixture).every(
          (value) => typeof value === "string" || typeof value === "number",
        ),
        true,
      );
      assert.equal(fixtureHostOptions(fixture).sessionStorage?.compression, "zstd");
      const storage = await SessionJournalStorage.open(
        sessionStorageConfig(fixture.dataDir, {}, { compression: "zstd" }),
        BACKGROUND_CONTEXT,
      );
      try {
        assert.equal(
          storage.sessionHeaders().length,
          2,
          "bootstrap root and new target both survive",
        );
        const internal = storage.conversationIdFor(fixture.sessionId);
        assert.ok(internal !== undefined);
        assert.equal(fixture.conversationId, String(internal));
        const target = conversationId(internal);
        let cursor: Parameters<SessionJournalStorage["scanEntries"]>[2] = undefined;
        const normalized = [];
        let previousId = 0;
        for (;;) {
          const page = await storage.scanEntries(
            { conversationId: target, order: "ascending" },
            137,
            cursor,
            BACKGROUND_CONTEXT,
          );
          for (const entry of page.items) {
            assert.ok(Number(entry.id) > previousId);
            previousId = Number(entry.id);
            const { id: _id, conversationId: entryConversation, ...content } = entry;
            assert.equal(entryConversation, target);
            normalized.push({ id: normalized.length + 1, ...content });
          }
          if (page.next === undefined) break;
          cursor = page.next;
        }
        assert.deepEqual(
          normalized,
          expected,
          "kinds, model content and timestamps are identical after id normalization",
        );
        assert.ok(
          previousId > expected.length,
          "bootstrap already consumed IDs in the global namespace",
        );
      } finally {
        await storage.close(BACKGROUND_CONTEXT);
      }
      // The registry/settings were not replaced by a synthetic transcript-only store.
      const settings = JSON.parse(
        await readFile(join(fixture.dataDir, "settings.json"), "utf8"),
      ) as { general: { providerTitles: boolean } };
      assert.equal(settings.general.providerTitles, false);
      assert.ok((await readdir(fixture.agentsDirectory)).length === 0);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("seeded session reopens in its workspace, publishes full open count, answers a real submit and disposes watch", async () => {
  const root = await ownedRoot();
  try {
    const fixture = await prepareFixture(root, "entries-1k");
    const measurements = createFeedMeasurements();
    const host = await openTestHost({
      ...fixtureHostOptions(fixture),
      feedMeasurements: measurements,
    });
    let stop: (() => void) | undefined;
    try {
      assert.ok((await host.listSessions()).some((row) => row.id === fixture.sessionId));
      assert.ok(
        (await host.listWorkspaces()).workspaces.some(
          (row) =>
            row.workspaceId === fixture.workspaceId && row.sessionIds.includes(fixture.sessionId),
        ),
      );
      const initial = signal();
      const answered = signal();
      const frames: { running: boolean; lastText: string | undefined }[] = [];
      stop = await host.watchSession(fixture.sessionId, (view) => {
        frames.push({ running: view.running, lastText: view.entries.at(-1)?.text });
        if (
          !view.running &&
          view.entries.some((entry) => entry.text === finalSeededAnswer(fixture.fixtureId))
        )
          initial.resolve();
        if (
          !view.running &&
          view.entries.some((entry) => entry.text === turnReply(fixture.fixtureId, 1))
        )
          answered.resolve();
      });
      await within(initial.promise);
      const opens = measurements
        .snapshot()
        .records.filter((record) => record.kind === "open" && record.outcome === "published");
      assert.equal(opens.length, 1);
      assert.equal(opens[0]?.entries, fixture.initialEntries);
      const result = await within(
        host.submitSession(
          fixture.sessionId,
          turnPrompt(fixture.fixtureId, 1),
          "frame-seed-integration-1",
        ),
      );
      assert.equal(result.status, "done");
      await within(answered.promise);
      assert.ok(
        measurements
          .snapshot()
          .records.some(
            (record) =>
              record.kind === "frame" &&
              record.outcome === "published" &&
              (record.entries ?? 0) > fixture.initialEntries,
          ),
      );
      stop();
      stop = undefined;
      const atStop = frames.length;
      await within(
        host.submitSession(
          fixture.sessionId,
          turnPrompt(fixture.fixtureId, 2),
          "frame-seed-integration-2",
        ),
      );
      // Disposing unregisters future work; existing asynchronous pre-disposal feed
      // work may still deliver its old idle value. It must never observe this new turn.
      assert.ok(
        frames
          .slice(atStop)
          .every((frame) => !frame.running && frame.lastText === turnReply(fixture.fixtureId, 1)),
        `disposed watcher received new-turn work: ${JSON.stringify(frames.slice(atStop))}`,
      );
    } finally {
      stop?.();
      await host.close();
    }
    assert.deepEqual(measurements.seal().invalidReasons, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("preparation refuses existing/nonempty roots without altering them", async () => {
  const root = await ownedRoot();
  try {
    await mkdir(join(root, "data"));
    await assert.rejects(
      prepareFixture(root, "entries-1k"),
      (error: unknown) =>
        error instanceof PerfError &&
        error.code === "PERF_SEED_FAILED" &&
        error.operation === "validate-root" &&
        error.path === root,
    );
    assert.deepEqual(await readdir(root), ["data"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a refused seed commit is a named failure and storage still closes", async () => {
  const root = await ownedRoot();
  let closed = false;
  try {
    await assert.rejects(
      prepareFixture(root, "entries-1k", {
        openStorage: async (config, context) => {
          const storage = await SessionJournalStorage.open(config, context);
          return {
            conversationIdFor: storage.conversationIdFor.bind(storage),
            scanEntries: storage.scanEntries,
            mintId: storage.mintId.bind(storage),
            commit: async () => ({
              kind: "refused",
              stored: 0,
              refused: new Error("test refusal"),
            }),
            close: async (closeContext) => {
              await storage.close(closeContext);
              closed = true;
            },
          };
        },
      }),
      (error: unknown) =>
        error instanceof PerfError &&
        error.code === "PERF_SEED_FAILED" &&
        error.operation === "commit-transcript" &&
        error.message.includes("entries-1k"),
    );
    assert.equal(closed, true);
    // Bootstrap lock and raw storage ownership have both been released on failure.
    const host = await openTestHost({
      dataDir: join(root, "data"),
      workspace: join(root, "workspace"),
      documentsDirectory: join(root, "documents"),
      skillRoots: { userAgentsHome: join(root, "agents") },
      instructionRoots: { dataAgentsDir: join(root, "data"), userAgentsHome: join(root, "agents") },
      sessionStorage: { compression: "zstd" },
      telemetry: { durable: false, ai: false },
    });
    try {
      assert.equal((await host.listSessions()).length, 2);
    } finally {
      await host.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("scripted reply accepts exact frame-v1 prompts only", () => {
  assert.equal(
    scriptedFixtureReply("entries-3k", turnPrompt("entries-3k", 30)),
    turnReply("entries-3k", 30),
  );
  for (const prompt of [
    "hello",
    turnPrompt("entries-1k", 1),
    "Reply with the marker frame-v1:entries-3k:turn-01.",
    `${turnPrompt("entries-3k", 1)}\n`,
  ]) {
    assert.throws(() => scriptedFixtureReply("entries-3k", prompt), /unexpected scripted prompt/);
  }
});
