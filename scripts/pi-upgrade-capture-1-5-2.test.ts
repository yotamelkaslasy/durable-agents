import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  assertCaptureArguments,
  assertCaptureVersion,
  CAPTURE_COMMAND,
  CAPTURE_VERSION,
} from "./pi-upgrade-capture-1-5-2.js";

test("old-fixture capture refuses an upgraded SDK rather than relabelling new output", () => {
  assert.doesNotThrow(() => assertCaptureVersion("1.5.2"));
  assert.throws(() => assertCaptureVersion("1.6.0"), /version 1\.6\.0; requires 1\.5\.2/);
  assert.throws(() => assertCaptureVersion(""), /requires 1\.5\.2/);
});

test("capture accepts no live input or alternate output directory", () => {
  assert.doesNotThrow(() => assertCaptureArguments([]));
  for (const args of [["--data-dir", "/live"], ["--out", "/live"], ["/live"]]) {
    assert.throws(() => assertCaptureArguments(args), /no arguments accepted/);
  }
});

test("committed evidence identifies the old SDK, real capture command and isolated effect", async () => {
  const fixture = JSON.parse(
    await readFile(
      new URL("../packages/host-storage/src/pi-1.5.2-compatibility.fixture.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(fixture.provenance.version, CAPTURE_VERSION);
  assert.equal(fixture.provenance.command, CAPTURE_COMMAND);
  assert.equal(fixture.provenance.isolated, true);
  assert.equal(fixture.provenance.effectsBeforeCapture, 1);
  assert.equal(fixture.records[0].type, "header");
  assert.ok(fixture.records.length > 1);
});
