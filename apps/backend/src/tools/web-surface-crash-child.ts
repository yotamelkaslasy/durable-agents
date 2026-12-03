import { openTestHost } from "../testing/test-host.js";

/**
 * Crash fixture for the required-context request fallback when nothing was compacted: the
 * run's first request commits the required cwd snapshot naming the configured page origin,
 * then that attempt is held open so the parent can SIGKILL the process. The reopened host is
 * configured with a different origin (the next run mode's), so its live assembly differs from
 * the text the log committed — the drift that must not make the committed snapshot look
 * missing. The resumed run re-drives the attempt with NO submit, which is the only path where
 * the guard decides presence.
 */

const dir = process.argv[2];
const workspace = process.argv[3];
if (dir === undefined || dir.length === 0) throw new Error("data dir required");
if (workspace === undefined || workspace.length === 0) throw new Error("workspace required");

const host = await openTestHost({
  dataDir: dir,
  workspace,
  // The `dev` mode's configured origin. The reopened host names the `start` mode's, so the
  // two processes disagree about the page URL without either observing a connection.
  webUrl: "http://localhost:5173",
  // The attempt stays open well past the parent's SIGKILL, so the reopened host resumes a
  // live run instead of finding an idle session.
  replyDelayMs: 30_000,
  reply: () => "final",
});
void host.submit("crash after a page-URL change", "web-surface-crash-1").catch(() => {});
console.log("ready");
setInterval(() => {}, 1_000);
