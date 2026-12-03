import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { openTestHost } from "../testing/test-host.js";
import { scripted } from "./test-harness.js";

/**
 * Crash fixture for the required-context request fallback: the run's first request commits
 * the instructions baseline and the required cwd snapshot, its huge assistant answer makes
 * a manual compaction cut them from the active surface, and the post-boundary request
 * attempt is held so the parent can SIGKILL the process. The reopened host resumes that run
 * with NO submit, so only the required-context guard can put the two messages back into the
 * request. The 17,000-word answer alone exceeds Pi's 20,000-token keep-recent window, which
 * is what makes the compaction actually cut the earlier context entries.
 */

const dir = process.argv[2];
const workspace = process.argv[3];
if (dir === undefined || dir.length === 0) throw new Error("data dir required");
if (workspace === undefined || workspace.length === 0) throw new Error("workspace required");

const host = await openTestHost({
  dataDir: dir,
  workspace,
  reply: scripted([
    // The run's first request: an oversized answer plus a tool round, so a compaction
    // admitted during the round cuts this request's context entries at the boundary.
    fauxAssistantMessage(
      [
        fauxText("word ".repeat(17_000)),
        fauxToolCall(
          "bash",
          { command: "sleep 1", description: "sleep for one second" },
          { id: "sleep-1" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    // The manual compaction's summary.
    "a clean summary",
    // The post-compaction request attempt is held open; the parent kills the process after
    // the durable compaction entry lands, leaving that attempt to be resumed.
    () => {
      const end = Date.now() + 30_000;
      while (Date.now() < end) {
        // busy-wait: this attempt must not answer before the parent's SIGKILL
      }
      return "final";
    },
  ]),
});
void host.submit("crash after compaction", "context-crash-1").catch(() => {});
setTimeout(() => {
  void host.compact(host.rootSessionId, "focus").catch(() => {});
}, 300);
console.log("ready");
setInterval(() => {}, 1_000);
