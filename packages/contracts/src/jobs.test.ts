import assert from "node:assert/strict";
import { test } from "node:test";
import { isLogOnlyEntryKind } from "./jobs.js";
import { STORAGE_RECOVERY_DRAFT_ENTRY_KIND } from "./storage-recovery.js";

test("recovered input archives are log-only, never transcript or model rows", () => {
  for (const kind of [
    "da.job-registered",
    "da.job-settled",
    "da.goal-verdict",
    STORAGE_RECOVERY_DRAFT_ENTRY_KIND,
  ]) {
    assert.equal(isLogOnlyEntryKind(kind), true, kind);
  }
  for (const kind of [
    "da.context",
    "da.goal-round",
    "da.storage-recovery",
    "da.storage-recovery-draft-future",
    "",
  ]) {
    assert.equal(isLogOnlyEntryKind(kind), false, kind);
  }
});
