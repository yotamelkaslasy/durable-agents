import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runTelemetryCli } from "./telemetry/cli/execute.js";

export { runTelemetryCli };

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  process.exitCode = runTelemetryCli(process.argv.slice(2));
}
