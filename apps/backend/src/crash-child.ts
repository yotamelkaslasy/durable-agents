import { openTestHost } from "./testing/test-host.js";

const dir = process.argv[2];
if (dir === undefined || dir.length === 0) throw new Error("data dir required");
const mode = process.argv[3] ?? "generation";

// A crash during a manual compaction: the scripted 30 s reply delay holds the
// summarizer open, so the parent's SIGKILL lands while the command row is "running".
// The marker is printed after `compact()` returns, i.e. after the row records its
// task id; the interval keeps the process alive until the parent kills it.
if (mode === "compaction") {
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 30_000 });
  await host.compact(host.rootSessionId);
  console.log("compaction-admitted");
  setInterval(() => {}, 1_000);
} else {
  const host = await openTestHost({ dataDir: dir, replyDelayMs: 60_000 });
  console.log("ready");
  await host.submit("crash-me", "crash-1");
}
