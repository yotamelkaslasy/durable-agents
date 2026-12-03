import { fauxAssistantMessage, fauxText, fauxThinking } from "@earendil-works/pi-ai";
import { openTestHost } from "./testing/test-host.js";

const dir = process.argv[2];
if (dir === undefined || dir.length === 0) throw new Error("data dir required");

const marker = "committed-partial";
const tail = "not-yet-committed-tail";
const host = await openTestHost({
  dataDir: dir,
  tokensPerSecond: 8,
  reply: () =>
    fauxAssistantMessage([
      fauxThinking(`${marker}\n${"word ".repeat(8000)}${tail}`),
      fauxText("final-answer-text"),
    ]),
});
console.log("ready");
// pi-durable 1.5.0 stores streamed progress in a deferred commit
// (`settings.progress.persistWithinMs`, default 1,000 ms): a watch sees the partial as
// soon as memory adopts it, but Storage gets it at the next boundary or after that
// window. Announce the partial only once the deferred store has had time to land, so the
// parent's SIGKILL leaves the "last committed partial" the reopen test asserts.
const PERSIST_WINDOW_MS = 1_500;
let announced = false;
const stop = await host.watchSession(host.rootSessionId, (view) => {
  if (announced) return;
  const hit = view.entries.some((entry) => entry.thinking?.includes(marker) === true);
  if (!hit) return;
  announced = true;
  setTimeout(() => console.log("partial"), PERSIST_WINDOW_MS);
});
await host.submit("go", "partial-1");
stop();
