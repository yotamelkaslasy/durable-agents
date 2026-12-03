# Live background-job output in the session header popover

Status: draft
Date: 2026-11-20
Author: Yotam Elkaslasy

## Overview

The session header's jobs popover expands a row into that job's retained output. The port reads
the window once, when the row expands, and never again while the panel stays open:
`apps/web/app/features/ai/ui/use-jobs-list-state.ts:174-192` issues one non-consuming
`Session.jobOutput` read, and a late answer from a collapsed expansion is dropped. The disclosure
is still named 'Show live output' (`apps/web/app/features/ai/ui/job-list-model.ts:50-53`), so the
surface promises more than it does.

Upstream DSH mounts an observation stream per expanded row: one `opened` anchor carrying the
job's projection, coalesced `output` batches from the caller's absolute offset, and one terminal
frame, with a resume offset so a reconnect never replays
(`packages/api/job-controller/src/types.ts`, `JobFollowRequest` and `JobFollowFrame`, at the DSH
pin). The port dropped that deliberately, and the deviation is recorded at
`apps/web/app/features/ai/ui/chat-jobs-popover.tsx:54-58`: the wire has no observation seam.

This record decides how the panel becomes live. The recommendation is to poll the existing read
while a live row is expanded — one non-consuming read a second from the cursor — and to keep the
observation seam as the named upgrade path (first a host-published tick, then a followed-output
object), not a prerequisite. The bounded, absolute-coordinate read stays the only way bytes reach
the page.

## The Problem

- A running job's panel is a still photograph. Bytes that arrive after the first read never
  appear; the user must collapse and re-expand to see them. A build that prints for a minute shows
  only its first window, under a label that says it is live.
- The roster does not hint at progress. `JobView.output.total` is a publication-time snapshot: the
  host republishes the session view when a job starts or settles, not on each append
  (`packages/host-jobs/src/tracking.ts:575-588` fills the ring without calling `onJobsChanged`), so
  the page cannot even learn that more bytes exist without reading.
- The record disagrees with itself. The DSH survey's candidate 2 is marked 'Landed' and says the
  popover 'streams it' (`docs/reference/dsh/execution-services.md:158-167`), while the port note and
  the hook say one-shot. The offset read landed; the stream did not.
- A stream is a real contract addition here. Chord's contract members in this tree are state
  members and unary methods (`packages/contracts/src/wire/index.ts:338-345` shows the Session
  remote's one state member), so an observation seam must be built from a watchable state or a
  tick; there is no `job.follow` stream member to port.

## Goals

- New bytes appear while a running row is expanded, without a collapse and re-expand.
- The panel stays a bounded window with honest coordinates: no duplicated bytes, no invented
  bytes, and the existing gap notice when retention dropped the head.
- The feed is consented by the expansion and stops on collapse, close, unmount, or settlement.
- No load when nothing is expanded, and one feed at a time.
- No change to the model's `job_output` cursor, the retention caps, or the durable job record.

## Non-Goals

- Live output inside transcript tool cards; a foreground call's own output already streams there
  while it waits.
- Changing job retention caps or the bounded ring.
- Multi-page fan-out, remote readers, or a new socket.
- Placing job output into the model's context automatically.

## Open Questions

- Is a one-second cadence live enough for this surface? Recommendation: yes — a build's output
  arrives in seconds, and the panel is a monitoring aid, not a terminal emulator.
- Should the panel keep polling a settled job? Recommendation: no — one final read after the
  roster frame captures the tail, then the timer stops.
- Should the feed run while the popover is open but the panel collapsed? Recommendation: no — the
  disclosure is the consent.
- Is a background-tab visibility pause needed? Proposal: not in this design; browsers throttle
  hidden-tab timers, and a closed panel stops the feed.
- Do we accept that the survey's 'Landed' line is wrong and correct it? Recommendation: yes, with
  the implementation.

## Critical User Journeys (CUJs)

1. Watching a running build: open the popover, expand the row; the first window appears, then new
   lines within a second. The dot and duration keep ticking.
2. Switching rows: the previous timer stops; the new expansion reads from its ring's oldest
   retained byte.
3. Settlement while open: the roster flips the row to completed; one final read captures the tail;
   the duration freezes and the timer stops.
4. Trimmed head: if retention dropped bytes past the cursor, the panel states the gap notice and
   continues from the retained head.
5. Closing: collapse or close clears the timer and the accumulated text; reopening reads a fresh
   window.
6. Reconnect: a carrier loss re-subscribes the session view; the panel's cursor is a number in the
   hook, and the next read resumes from it.

## Technical Plan (Architecture)

Recommended: client polling of the existing read.

- Data path unchanged: `Session.jobOutput` (`packages/contracts/src/wire/index.ts:489-510`) →
  `host.jobOutput` (`apps/backend/src/wire/jobs.ts:18-23`) → `readJobOutput` → `JobRing.readAt`
  (`packages/host-jobs/src/registry.ts:200-225`). The read is non-consuming; `next` is a chunk
  boundary; `earliest` is the retained head; `lossy` states a dropped prefix; the running ring is
  capped at 256 KiB (`packages/host-jobs/src/constants.ts:2`).
- One feed for the one expanded row. While the expansion names a live job (`running` or
  `stopping`) and a read is ready, a 1,000 ms interval reads from the accumulated `next` — the
  display clock's existing cadence, one interval more. A read in flight suppresses the next tick.
- The first read keeps its fresh anchor at `job.output.earliest`; later reads send `from = next`,
  so each answer carries only new chunks.
- Merge by absolute offset: skip chunks at or before the cursor, append the rest, advance to
  `next`. The read is idempotent, so a retried tick cannot duplicate bytes.
- `earliest > cursor` or `lossy` appends the existing gap notice and re-anchors the display at
  `earliest`; dropped bytes are never invented.
- The roster settlement frame stops the timer and triggers one final read from the cursor; a
  settled trim can make that read lossy, which states the gap.
- Collapse, close, and unmount clear the timer and the accumulated text; reopening reads from the
  retained window. No new wire, host, durable, or socket code.

## Alternatives Considered

- **Host-published tick (the survey's M variant).** Add a small state member to the `Session`
  remote (for example `jobOutputTick: { jobId, next }`), fed by a new `JobRegistry.watchOutput`
  listener, and have the page re-read from the tick. Push instead of polling, at the cost of a
  contract member, a host feed, a client subscription
  (`packages/client-connection/src/client.ts:629` is the session-view precedent), and one state
  publication per append. Deferred: adopt when 1 Hz is judged too coarse or a second reader
  appears.
- **Followed-output object (the survey's L variant).** A remote addressed by
  `{ sessionId, jobId }` with a watchable state carrying output frames or the bounded window;
  closest to `job.follow`. Chord has no stream members, so the object must define the initial
  window versus append batches, reconnect resync, and a bounded state. More machinery than one
  local page needs now.
- **Publish the session view on every append and re-read on the frame.** Rejected: it sends the
  whole session projection per chunk and changes the host's publication cadence for a page-side
  concern.
- **Keep the snapshot.** Rejected if the disclosure is meant to be watched; it keeps a label that
  overpromises.

## Detailed Implementation Plan

- `apps/web/app/features/ai/ui/job-list-model.ts`: `FEED_TICK_MS = 1_000`; a pure
  `mergeOutput(view, cursor, text)` returning the appended text, the next cursor, and whether the
  answer was lossy, with its own tests.
- `apps/web/app/features/ai/ui/use-jobs-list-state.ts`: replace the single output state with a
  growing read state (`seq`, `read`, `text`, `next`, `gap`); the feed effect keys on the expanded
  key, `isLiveJob(job)`, and readiness; cleanup clears the timer; a settle transition does the
  final read; the existing sequence check drops a late answer from a superseded expansion.
- `apps/web/app/features/ai/ui/chat-job-row.tsx`: render the accumulated text through the
  existing `TerminalBlock`; the Copy control copies the accumulated text; the empty and gap
  states keep their current placement.
- Tests in `chat-jobs-popover-actions.test.tsx` with fake timers and a scripted read: appends and
  cursor advance; no read while collapsed, closed, or settled; one read in flight; gap notice and
  re-anchor; late answer dropped; final read on settle.
- Update the two records that disagree: the port deviation gains 'the panel polls the
  non-consuming read while a live row is expanded', and
  `docs/reference/dsh/execution-services.md:158-167` stops claiming the popover streams the read.

## Verification Plan

- `vp test run chat-jobs-popover` with fake timers; then the full `apps/web` suite.
- Host and contract suites unchanged; no wire path moves.
- Manual: run `for i in $(seq 1 10); do echo line $i; sleep 1; done` as a background bash job
  with the popover open; observe appends at the cadence; collapse and confirm the read count
  stops; let it settle and confirm the tail and the frozen duration.
- Gates: `vp check`, the web suite, and the documentation gates for the edited records.

## Risks and Mitigations

- **A read per second per open panel.** One expanded row at a time, one read in flight, deltas
  only; the ring caps at 256 KiB.
- **Duplicate bytes.** Cursor-based merge; `next` is a chunk boundary; overlapping chunks are
  skipped by offset.
- **Dropped bytes mid-feed.** `earliest > cursor` or `lossy` re-anchors and states the gap.
- **Settlement race.** The roster frame is authoritative; the final read may be lossy, which is
  stated rather than guessed.
- **Background tabs.** Browsers throttle timers; a closed panel stops the feed. A visibility pause
  is a later refinement.
- **Scope creep toward a stream.** The alternatives name the trigger (a sub-second need or a
  second reader) for revisiting; this design does not approve a wire change.
