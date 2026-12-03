import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationId } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { TitleError } from "./errors.js";
import {
  applyProviderTitle,
  citeTitleEntry,
  ensureTitle,
  readTitle,
  readTitleRecord,
  renameTitle,
  TITLE_MAX_BYTES,
} from "./title.js";

const CONVERSATION = 7 as ConversationId;
const CTX = {} as SessionContext;
const TITLE_KEY = "da.title:" + String(CONVERSATION);

/** One document token, as far as the in-memory store needs it. */
type FakeDocToken = {
  readonly definition: {
    readonly kind: string;
    readonly version: number;
    initial(): Record<string, unknown>;
    migrate?(value: Record<string, unknown>, fromVersion: number): Record<string, unknown>;
  };
};

/** One stored document, with the version its value was written under. */
interface StoredDoc {
  version: number;
  value: Record<string, unknown>;
}

/**
 * The harness surface the title writers use, backed by an in-memory document map.
 * A read materializes a lower stored version through `migrate` (the harness rule); a
 * `tx.doc` write upgrades it, as a version change stores a base.
 */
class FakeRuntime {
  readonly docs = new Map<string, StoredDoc>();

  /** Seed a document at a historical version, as an older host wrote it. */
  seed(token: FakeDocToken, value: Record<string, unknown>, version: number): void {
    this.docs.set(token.definition.kind + ":" + String(CONVERSATION), { version, value });
  }

  valueOf(kind: string): Record<string, unknown> | undefined {
    return this.docs.get(kind + ":" + String(CONVERSATION))?.value;
  }

  storedVersion(kind: string): number | undefined {
    return this.docs.get(kind + ":" + String(CONVERSATION))?.version;
  }

  async snapshot(
    token: FakeDocToken,
    id: ConversationId,
  ): Promise<Record<string, unknown> | undefined> {
    const stored = this.docs.get(token.definition.kind + ":" + String(id));
    if (stored === undefined) return undefined;
    if (stored.version > token.definition.version) {
      throw new Error(`${token.definition.kind} has newer version ${String(stored.version)}`);
    }
    if (stored.version < token.definition.version) {
      if (token.definition.migrate === undefined) {
        throw new Error(`${token.definition.kind} requires migration`);
      }
      // A read materializes; it does not rewrite the stored value.
      return token.definition.migrate(stored.value, stored.version);
    }
    return stored.value;
  }

  async commit<T>(
    change: (tx: {
      doc: (token: FakeDocToken, id: ConversationId) => Record<string, unknown>;
    }) => T | Promise<T>,
  ): Promise<T> {
    return change({ doc: (token, id) => this.docFor(token, id) });
  }

  docFor(token: FakeDocToken, id: ConversationId): Record<string, unknown> {
    const key = token.definition.kind + ":" + String(id);
    const existing = this.docs.get(key);
    if (existing === undefined) {
      const created = { version: token.definition.version, value: token.definition.initial() };
      this.docs.set(key, created);
      return created.value;
    }
    if (existing.version < token.definition.version) {
      if (token.definition.migrate === undefined) {
        throw new Error(`${token.definition.kind} requires migration`);
      }
      existing.value = token.definition.migrate(existing.value, existing.version);
      existing.version = token.definition.version;
    }
    return existing.value;
  }
}

function stored(fake: FakeRuntime): string {
  return String(fake.valueOf("da.title")?.["title"]);
}

function record(fake: FakeRuntime): Record<string, unknown> | undefined {
  return fake.valueOf("da.title");
}

test("ensureTitle strips terminal controls and directional marks", async () => {
  const fake = new FakeRuntime();
  const title = await ensureTitle(
    fake as unknown as SessionRuntime,
    CONVERSATION,
    "\u001b]0;window\u0007\u001b[31m  Hello \u001b[0m\n world\u202e",
    CTX,
  );

  assert.equal(title, "Hello world");
  assert.equal(stored(fake), "Hello world");
  assert.deepEqual(record(fake), {
    title: "Hello world",
    source: "fallback",
    messageEntryIds: [],
  });
});

test("ensureTitle truncates a long ASCII title inside the byte budget", async () => {
  const fake = new FakeRuntime();
  const title = await ensureTitle(
    fake as unknown as SessionRuntime,
    CONVERSATION,
    "a".repeat(130),
    CTX,
  );

  assert.ok(title !== undefined);
  assert.equal(title, "a".repeat(TITLE_MAX_BYTES - 3) + "…");
  assert.ok(Buffer.byteLength(title, "utf8") <= TITLE_MAX_BYTES);
});

test("truncation never splits a code point at the byte boundary", async () => {
  const fake = new FakeRuntime();
  // 31 code points at four bytes each exceed 120 bytes; 29 fit beside the ellipsis.
  const title = await ensureTitle(
    fake as unknown as SessionRuntime,
    CONVERSATION,
    "😀".repeat(31),
    CTX,
  );

  assert.equal(title, "😀".repeat(29) + "…");
  assert.ok(Buffer.byteLength(title ?? "", "utf8") <= TITLE_MAX_BYTES);
  assert.doesNotMatch(title ?? "", /\p{Cs}/u);
});

test("a v1 document migrates to a fallback title with no citations and no route", async () => {
  const fake = new FakeRuntime();
  // The exact v1 shape: one `title` string, version 1.
  const key = TITLE_KEY;
  fake.docs.set(key, { version: 1, value: { title: "Old v1 title" } });

  const read = await readTitleRecord(fake as unknown as SessionRuntime, CONVERSATION, CTX);

  assert.deepEqual(read, {
    title: "Old v1 title",
    source: "fallback",
    messageEntryIds: [],
  });
  // A read does not rewrite: the store still holds the v1 value until a write.
  assert.equal(fake.storedVersion("da.title"), 1);
  assert.deepEqual(fake.valueOf("da.title"), { title: "Old v1 title" });
});

test("a v1 document is written as v2 by the next write", async () => {
  const fake = new FakeRuntime();
  fake.docs.set(TITLE_KEY, { version: 1, value: { title: "Old v1 title" } });

  await renameTitle(fake as unknown as SessionRuntime, CONVERSATION, "Renamed", CTX);

  assert.equal(fake.storedVersion("da.title"), 2);
  assert.deepEqual(record(fake), {
    title: "Renamed",
    source: "user",
    messageEntryIds: [],
  });
});

test("readTitle cleans an old stored title without rewriting it", async () => {
  const fake = new FakeRuntime();
  fake.docs.set(TITLE_KEY, {
    version: 2,
    value: { title: "\u001b[2JOld\u0007 title", source: "fallback", messageEntryIds: [] },
  });

  const title = await readTitle(fake as unknown as SessionRuntime, CONVERSATION, CTX);

  assert.equal(title, "Old title");
  assert.equal(stored(fake), "\u001b[2JOld\u0007 title");
});

test("ensureTitle replaces a control-only stored title", async () => {
  const fake = new FakeRuntime();
  fake.docs.set(TITLE_KEY, {
    version: 2,
    value: { title: "\u001b[0m", source: "fallback", messageEntryIds: [] },
  });

  const title = await ensureTitle(
    fake as unknown as SessionRuntime,
    CONVERSATION,
    "Fresh title",
    CTX,
  );

  assert.equal(title, "Fresh title");
  assert.equal(stored(fake), "Fresh title");
});

test("ensureTitle does not overwrite an existing title", async () => {
  const fake = new FakeRuntime();
  await ensureTitle(fake as unknown as SessionRuntime, CONVERSATION, "First", CTX);

  const title = await ensureTitle(fake as unknown as SessionRuntime, CONVERSATION, "Second", CTX);

  assert.equal(title, "First");
  assert.equal(stored(fake), "First");
});

test("citeTitleEntry records the committed entry, and refuses a different one", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);

  assert.equal(await citeTitleEntry(harness, CONVERSATION, "first prompt", "5", CTX), true);
  assert.deepEqual(record(fake)?.["messageEntryIds"], ["5"]);
  // The same entry is idempotent; a different one cannot replace the citation.
  assert.equal(await citeTitleEntry(harness, CONVERSATION, "first prompt", "5", CTX), true);
  assert.equal(await citeTitleEntry(harness, CONVERSATION, "first prompt", "6", CTX), false);
  assert.deepEqual(record(fake)?.["messageEntryIds"], ["5"]);
  // A rewritten title wins over a late citation.
  await renameTitle(harness, CONVERSATION, "renamed", CTX);
  assert.equal(await citeTitleEntry(harness, CONVERSATION, "first prompt", "5", CTX), false);
  assert.equal(record(fake)?.["source"], "user");
});

test("a provider result replaces only the same-prompt fallback and records its route", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);

  const applied = await applyProviderTitle(
    harness,
    CONVERSATION,
    {
      expectedFallback: "first prompt",
      title: "\u001b[32mProvider name\u001b[0m",
      entryId: "5",
      route: { provider: "mock", modelId: "mock-1" },
    },
    CTX,
  );

  assert.equal(applied, true);
  assert.deepEqual(record(fake), {
    title: "Provider name",
    source: "provider",
    messageEntryIds: ["5"],
    route: { provider: "mock", modelId: "mock-1" },
  });
  // A later result for a different prompt changes nothing.
  assert.equal(
    await applyProviderTitle(
      harness,
      CONVERSATION,
      {
        expectedFallback: "other prompt",
        title: "Other",
        entryId: "6",
        route: { provider: "mock", modelId: "mock-1" },
      },
      CTX,
    ),
    false,
  );
  // Nor does a second result for the same prompt: the document is no longer fallback.
  assert.equal(
    await applyProviderTitle(
      harness,
      CONVERSATION,
      {
        expectedFallback: "first prompt",
        title: "Second",
        entryId: "5",
        route: { provider: "mock", modelId: "mock-1" },
      },
      CTX,
    ),
    false,
  );
  assert.equal(record(fake)?.["title"], "Provider name");
});

test("a provider result accepts a fallback cited by the same entry", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  await citeTitleEntry(harness, CONVERSATION, "first prompt", "5", CTX);

  assert.equal(
    await applyProviderTitle(
      harness,
      CONVERSATION,
      {
        expectedFallback: "first prompt",
        title: "Named",
        entryId: "5",
        route: { provider: "p", modelId: "m" },
      },
      CTX,
    ),
    true,
  );
  // A cited fallback from a different entry is not this result's prompt.
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  await renameTitle(harness, CONVERSATION, "first prompt", CTX);
  await applyProviderTitle(
    harness,
    CONVERSATION,
    {
      expectedFallback: "first prompt",
      title: "Named",
      entryId: "5",
      route: { provider: "p", modelId: "m" },
    },
    CTX,
  );
  // A user rename of the same text still wins: the source is not fallback.
  assert.equal(record(fake)?.["source"], "user");
  assert.deepEqual(record(fake)?.["messageEntryIds"], []);
});

test("a user rename writes source user and defeats an in-flight provider result", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);

  await renameTitle(harness, CONVERSATION, "Chosen name", CTX);

  assert.deepEqual(record(fake), {
    title: "Chosen name",
    source: "user",
    messageEntryIds: [],
  });
  const applied = await applyProviderTitle(
    harness,
    CONVERSATION,
    {
      expectedFallback: "first prompt",
      title: "Provider name",
      entryId: "5",
      route: { provider: "mock", modelId: "mock-1" },
    },
    CTX,
  );
  assert.equal(applied, false);
  assert.equal(record(fake)?.["title"], "Chosen name");
  assert.equal(record(fake)?.["source"], "user");
});

test("a user rename over a provider title drops the route and citations", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);
  await applyProviderTitle(
    harness,
    CONVERSATION,
    {
      expectedFallback: "first prompt",
      title: "Provider name",
      entryId: "5",
      route: { provider: "p", modelId: "m" },
    },
    CTX,
  );

  await renameTitle(harness, CONVERSATION, "Chosen name", CTX);

  assert.deepEqual(record(fake), {
    title: "Chosen name",
    source: "user",
    messageEntryIds: [],
  });
});

test("an empty or control-only provider result leaves the fallback title", async () => {
  const fake = new FakeRuntime();
  const harness = fake as unknown as SessionRuntime;
  await ensureTitle(harness, CONVERSATION, "first prompt", CTX);

  assert.equal(
    await applyProviderTitle(
      harness,
      CONVERSATION,
      {
        expectedFallback: "first prompt",
        title: "\u001b[0m\u200b ",
        entryId: "5",
        route: { provider: "p", modelId: "m" },
      },
      CTX,
    ),
    false,
  );
  assert.deepEqual(record(fake), {
    title: "first prompt",
    source: "fallback",
    messageEntryIds: [],
  });
});

test("renameTitle sanitizes and clips, and refuses a control-only title", async () => {
  const fake = new FakeRuntime();
  const title = await renameTitle(
    fake as unknown as SessionRuntime,
    CONVERSATION,
    "\u001b[31mRenamed\u001b[0m",
    CTX,
  );
  assert.equal(title, "Renamed");
  assert.equal(stored(fake), "Renamed");

  await assert.rejects(
    renameTitle(fake as unknown as SessionRuntime, CONVERSATION, "\u001b[0m\u200b", CTX),
    TitleError,
  );
});
