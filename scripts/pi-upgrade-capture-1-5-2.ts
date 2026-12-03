/** One-shot entrypoint; the existing backend dependency owner implements the capture. */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertCaptureArguments,
  captureOldFixture,
} from "../apps/backend/src/testing/pi-upgrade-capture.js";

export {
  assertCaptureArguments,
  assertCaptureVersion,
  CAPTURE_COMMAND,
  CAPTURE_VERSION,
} from "../apps/backend/src/testing/pi-upgrade-capture.js";

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assertCaptureArguments(process.argv.slice(2));
  const fixture = await captureOldFixture();
  await writeFile(
    new URL("../packages/host-storage/src/pi-1.5.2-compatibility.fixture.json", import.meta.url),
    `${JSON.stringify(fixture, null, 2)}\n`,
  );
  console.log("Captured real 1.5.2 journal and live unsafe task; no live store or network used.");
}
