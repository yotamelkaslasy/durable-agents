import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScheduleCreateInput } from "@durable-agents/contracts";
import { creationFingerprint } from "./creation-identity.js";
const input: ScheduleCreateInput = {
  requestId: "00000000-0000-4000-8000-000000000001",
  title: " A 🌱 ",
  prompt: "é\né",
  timing: { kind: "after", afterSeconds: 60 },
  target: { kind: "session", sessionId: "s" },
};
test("canonical UTF8 tuple vector preserves exact Unicode and whitespace", () => {
  assert.equal(
    creationFingerprint(input),
    "65fa3835235b714303b3040da3a7422aa2ea2b5893bf52716f67cf003ce9ca63",
  );
  assert.equal(creationFingerprint({ ...input, requestId: "another" }), creationFingerprint(input));
  assert.equal(
    creationFingerprint({ ...input, target: { sessionId: "s", kind: "session" } }),
    creationFingerprint(input),
  );
  for (const changed of [
    { ...input, title: input.title.trim() },
    { ...input, prompt: input.prompt.normalize("NFC") },
  ])
    assert.notEqual(creationFingerprint(changed), creationFingerprint(input));
});
test("weekly and new_once canonical tuple has a stable digest", () => {
  assert.equal(
    creationFingerprint({
      ...input,
      title: "Task",
      prompt: "Instruction",
      timing: { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [5, 1] },
      target: { kind: "new_once", workspaceId: "workspace-1" },
    }),
    "7fb1a15fc2b9663928250334cecec29cea87b824f5734302ccca8ab4bd02ea0b",
  );
});
test("every supplied timing and destination field participates", () => {
  const timings: ScheduleCreateInput["timing"][] = [
    { kind: "at", at: "2030-01-01T00:00:00Z" },
    { kind: "after", afterSeconds: 60 },
    { kind: "every", everySeconds: 60 },
    { kind: "daily", time: "09:00", timeZone: "UTC" },
    { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1, 5] },
    { kind: "cron", expression: "0 9 * * *", timeZone: "UTC" },
    { kind: "rrule", rrule: "DTSTART:20300101T000000Z\nRRULE:FREQ=DAILY" },
  ];
  const hashes = new Set<string>();
  for (const timing of timings)
    for (const target of [
      { kind: "session", sessionId: "s" },
      { kind: "new", workspaceId: "w" },
      { kind: "new_once", workspaceId: "w" },
    ] as const)
      hashes.add(creationFingerprint({ ...input, timing, target }));
  assert.equal(hashes.size, 21);
  assert.notEqual(
    creationFingerprint({
      ...input,
      timing: { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [1, 5] },
    }),
    creationFingerprint({
      ...input,
      timing: { kind: "weekly", time: "09:00", timeZone: "UTC", weekdays: [5, 1] },
    }),
  );
});
