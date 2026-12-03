import assert from "node:assert/strict";
import test from "node:test";
import {
  ATTACHMENT_MAX_IMAGE_BYTES,
  STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
} from "@durable-agents/contracts";
import type { EntryRecord, SubmissionRecord } from "@earendil-works/pi-durable";
import type { SessionContext, SessionRuntime } from "./definition.js";
import { RecoveredInputError, StorageRecoveryCorruptError } from "./errors.js";
import { RecoveredInputs } from "./recovered-inputs.js";

const generation = "6ea621c4-1466-4a78-ab40-2d91b916ca26";
const recoveryId = "24b74702-0753-4876-9445-9b52e309140f";
function archive(id: number, text: string, image = "AQID"): EntryRecord {
  return {
    id,
    conversationId: 7,
    kind: STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
    data: {
      recoveryId,
      originalSubmissionId: String(id + 200),
      item: {
        id: id + 200,
        mode: "followUp",
        content: [
          { type: "text", text },
          { type: "image", data: image, mimeType: "image/png" },
        ],
        entry: { kind: "original-input", data: { author: "reader" } },
      },
    },
  } as unknown as EntryRecord;
}
function reader(entries: Map<number, EntryRecord>, changes: number[]): RecoveredInputs {
  const runtime = {
    async commit(action: (tx: { entry(id: number): EntryRecord | undefined }) => unknown) {
      return action({ entry: (id) => entries.get(id) });
    },
  } as unknown as SessionRuntime;
  return new RecoveredInputs({
    generation,
    runtime,
    context: {} as SessionContext,
    storage: {} as ConstructorParameters<typeof RecoveredInputs>[0]["storage"],
    watchChanged: (id) => {
      changes.push(Number(id));
    },
  });
}

test("many exact image archives keep bounded newest window and cursor rejects stale revision", async () => {
  const entries = new Map<number, EntryRecord>();
  const changes: number[] = [];
  const index = reader(entries, changes);
  // Seventy episodes with maximum-size retained images: projection must still carry
  // only bounded previews and entry pointers, never image payload copies.
  const maxImage = Buffer.alloc(ATTACHMENT_MAX_IMAGE_BYTES).toString("base64");
  for (let id = 1; id <= 70; id++) {
    const entry = archive(id, `entry ${id} ${"🧭".repeat(10_000)}`, maxImage);
    entries.set(id, entry);
    index.recordArchive(entry);
  }
  const first = index.page("session", 7 as EntryRecord["conversationId"]);
  assert.equal(first.total, 70);
  assert.equal(first.items.length, 20);
  assert.equal(first.items[0]?.id, "70");
  assert.equal(Array.from(first.items[0]!.text).length, 200);
  assert.equal(first.items[0]?.attachmentCount, 1);
  assert.equal(changes.length, 70);
  assert.ok(first.nextCursor);
  const second = index.page("session", 7 as EntryRecord["conversationId"], first.nextCursor);
  assert.equal(second.items[0]?.id, "50");
  const exact = (await index.exact("70", 7 as EntryRecord["conversationId"])).item;
  assert.deepEqual(
    exact,
    (entries.get(70)!.data as { item: unknown }).item,
    "exact maximum-sized image bytes and provenance stay in archive",
  );
  if (typeof exact.content !== "string") {
    assert.equal(exact.content[1]?.type, "image");
    assert.equal(exact.content[1]?.type === "image" && exact.content[1].data, maxImage);
  }
  index.recordSubmission({
    id: 900,
    conversationId: 7,
    requestId: "recovery:270",
    type: "input",
    status: "queued",
  } as unknown as SubmissionRecord);
  assert.equal(index.page("session", 7 as EntryRecord["conversationId"]).total, 69);
  assert.throws(
    () => index.page("session", 7 as EntryRecord["conversationId"], first.nextCursor),
    RecoveredInputError,
  );
  assert.throws(
    () => index.page("foreign", 7 as EntryRecord["conversationId"], second.nextCursor),
    RecoveredInputError,
  );
  assert.throws(
    () => index.page("session", 7 as EntryRecord["conversationId"], "not-json"),
    RecoveredInputError,
  );
  assert.equal(changes.length, 71);
});

test("archive and receipt collisions fail closed without duplicating projection", () => {
  const changes: number[] = [];
  const index = reader(new Map(), changes);
  const one = archive(1, "a");
  index.recordArchive(one);
  assert.throws(() => index.recordArchive(one), StorageRecoveryCorruptError);
  assert.throws(
    () =>
      index.recordSubmission({
        id: 90,
        conversationId: 8,
        requestId: "recovery:201",
        type: "write",
        status: "done",
        entry: 1,
      } as unknown as SubmissionRecord),
    StorageRecoveryCorruptError,
  );
  assert.equal(index.page("session", 7 as EntryRecord["conversationId"]).total, 1);
  assert.deepEqual(changes, [7]);
});
