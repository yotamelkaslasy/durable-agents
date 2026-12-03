# Session export and import: a portable, provable bundle

Status: draft
Date: 2026-11-19
Author: Yotam Elkaslasy

## Overview

The store has no portable unit. A session is spread across its own journal, its descendants'
journals, the journals that created the documents and conversations it writes (the replay closure),
the artifact files its transcript names, and the telemetry traces of its conversations; its place in
the rail and its pin live in `da.workspaceRegistry`, a document that is not in any of those journals.
Copying journal directories is therefore not a copy of a session — it fails replay with
`Unknown document`, drops telemetry and artifacts, and cannot restore a pin.

A manual export proved the shape on the operator's store: nine pinned roots closed over **98
journals / 107.5 MB**, with **64.8 MB** of telemetry covering **98/98 conversations, 29,405 spans,
zero mismatches and zero extra spans**, per-journal sha256, and every task record terminal. That
bundle imports into a fresh install and opens in seconds.

This design makes that a product capability, in two layers. **The base is a store-level, verified
bundle** — export writes a manifest and proves the journals replay on a scratch store; import admits
a bundle only after the same proof and only on a store it can attach to. **The handoff is a
user-facing capability** (rail export, Settings import, file/share flows) that is specified by its own
later design and consumes the base unchanged. The one-off scripts used for the 2026-11-19 reset are
not the contract and are retired when the base lands.

## The Problem

There is no answer today to "move these sessions to that install", and every workaround fails in a
different place.

- **Journals alone do not replay.** A pinned session's commits can write documents and conversations
  created by journals that are not its descendants. The store validates this on open: the manual
  subset attempt failed with `session store commit … failed to replay: Unknown document`.
- **The registry is not in the journals.** Pins, archive state and workspace membership live in
  `da.workspaceRegistry`. Importing a store's journals without it makes the host refuse to open
  ("holds sessions but no Workspace registry document"); importing the old document instead carries
  ids of sessions that no longer exist.
- **Telemetry has no per-session row.** Spans carry a task id, an AI request carries provider/model,
  and only `pi.durable.submit` names `conversation.id`. The unit that can be kept whole is the trace,
  which is one submission. A naive "copy the sqlite" keeps everything, including deleted sessions; a
  naive "skip telemetry" loses the operator's spend and failure evidence.
- **Artifacts are unreferenced files.** Tool results keep an opaque artifact id; the files under
  `<data>/artifacts/` are removed only by age (`retention.artifactDays`). Nothing ties them to a
  session's life, so nothing exports or deletes them with it.
- **The closure is wider than the lineage.** The 2026-11-19 import of nine pinned roots needed 98
  journals and introduced 90 top-level sessions the operator never asked for; replay requires them,
  but the rail has no concept of a supporting row, so the import archived 89 of them by hand.
- **The worked-around delete is the same question.** A hard delete purges journals, tombstones the
  ids, forgets rail rows and prunes schedules, but leaves telemetry spans and artifact files. The
  ownership closure this design defines is what a complete delete needs; see the handoff below.

## Goals

- One bundle format, versioned and self-describing, that contains everything a session needs to
  continue on another install: the lineage journals, the replay closure, the artifacts their
  transcripts name, the telemetry traces of their conversations, and the pin order.
- Export proves the bundle before it is written out: the journals replay on a scratch store, hashes
  are recorded, and every refused or missing referent is named.
- Import admits a bundle only after the same proof, into a store that can take it, under the
  single-writer claim, with no partial state left on failure.
- The base is usable from the operator CLI first (`pnpm sessions export|import`); the page and any
  sharing story consume it later.
- The ownership closure is one function shared with delete and with future retention work.

## Non-Goals

- Sharing, sync or a remote session library. The handoff design owns the user-facing flow.
- Whole-store backup or restore; a data-directory copy already does that and the startup cost is the
  subject of its own design.
- Compacting, rewriting or redacting transcripts. A bundle carries the committed bytes.
- Cross-version migration of the journal format.
- Changing delete semantics. The complete-delete design reuses this closure and owns that change.

## Open Questions

1. **Bundle scope.** One top-level session and its lineage, an explicit set of roots, or a whole
   workspace row? The manual bundle was a set (the nine pins).
2. **Packaging.** A directory with `manifest.json` (what this run produced) or one archive file
   (`.tar.zst` / a named extension) with the manifest inside? One file is friendlier for sharing.
3. **Telemetry policy.** Filtered to the exported conversations (proven lossless for them) with
   host-wide metric rollups copied as-is, copied whole, or excluded from the default bundle?
4. **Pins and workspace row.** Recreate them automatically (requires the target workspace path to
   exist), or import sessions ungrouped and leave pinning to the user?
5. **Artifact scope.** All artifact files, or only ids named by the exported transcripts' entries?
6. **Import destination when the session cwd does not exist on the target machine.** Refuse the
   bundle, import with the cwd rewritten (forks history), or import and let the first run fail loud?
7. **Secrets.** Transcripts can contain credentials and tool output. Warn, refuse by default, or
   trust the operator?
8. **Supporting sessions.** The closure import of the nine requested roots on 2026-11-19 brought 98
   journals and surfaced **90 other top-level sessions** (EGM stage sessions and worktree sessions
   whose documents the pinned journals write). Import them as archived/hidden supporting rows,
   refuse and ask for a larger request, or import them visible? The manual import archived the 89
   non-root rows, which is reversible and leaves the nine pins plus the host root visible.

## Critical User Journeys (CUJs)

- **CUJ-1 Operator moves pinned sessions to a clean install.** Export the set, import it into a fresh
  data directory, pin order restored, transcripts open, telemetry present, startup stays small.
- **CUJ-2 A user moves one session to another machine.** Export one root, carry the bundle, import it
  on the target, continue the conversation there.
- **CUJ-3 Import refuses a bad bundle without touching the store.** A missing journal, a hash
  mismatch or a foreign format fails by name before any directory, tombstone or registry write.
- **CUJ-4 The complete-delete design reuses the closure.** "What belongs to this session" is one
  answer for export, delete and retention.

## Technical Plan (Architecture)

**Ownership closure** (`host-storage`, pure over the store's journals):

- The set starts from the requested roots, adds every descendant by `header.parentSession`, then
  closes over referents: for each journal in the set, the creator of every `document.change`,
  `document.retire` and `document.copy` source it writes, and the creator of every conversation an
  entry, task or submission names. Repeat to a fixed point; refuse when a creator is missing or
  tombstoned.
- Verified shape on the operator store: 9 roots → 98 journals, 0 uncreated references.

**Bundle** (`manifest.json` + payload), format version 1:

| Field | Content |
| --- | --- |
| `format`, `version` | Bundle format identity; import refuses an unknown version |
| `source` | Store identity and the closure computation's inputs (requested roots) |
| `journals` | Per path: session id, conversation id, cwd, parent, bytes, sha256 |
| `pinned` | Pinned order to restore, and the workspace path each row belongs to |
| `telemetry` | Source trace ids and per-conversation span counts, for verification |
| `artifacts` | Artifact ids and sha256 |
| `tasks` | Terminal/non-terminal counts at export time (a resumed task is a warning) |
| `verification` | Scratch-store open result, refusals, entry counts |

**Telemetry extraction**: conversations from the manifest → `pi.durable.submit` spans matching
`$.conversation.id` → their `trace_id`s (one submission each) → every span in those traces, plus the
schema row; metric rollups are host-wide and carry no session identity, so question 3 decides them.

**Import admission**: require the data-directory claim (the store is single-writer); require the
registry document (a fresh install runs its first-use open before any import); verify the manifest
and hashes; copy into a staging directory inside the target project key and rename it into place per
journal; reopen the store and confirm the sessions list, then attach membership by cwd reconciliation
and restore pins in one registry commit. Any failure removes the staged directories and leaves the
tombstone ledger and registry untouched.

## Alternatives Considered

- **Copy the whole data directory.** Simple and exact, but moves every session (the startup cost
  this store already pays) and cannot merge into an existing install.
- **Copy journal directories only.** What failed in practice: replay refused the store, telemetry was
  lost, pins did not come back.
- **Flatten to transcripts / Markdown exports.** Loses durability, forking, tasks and usage; useful
  as an adjunct, not as the portability unit.
- **Move the store to SQLite first (the pi-pocket shape).** Orthogonal; changes the substrate, not
  the portability contract, and would still need this closure.

## Detailed Implementation Plan

1. `host-storage`: `planSessionExport`, `verifySessionBundle`, `applySessionImport`, the manifest
   schema and the stable refusal codes (`SESSION_EXPORT_*`, `SESSION_IMPORT_*`); tests over synthetic
   stores for the closure, a missing creator, a hash mismatch and a mid-import failure.
2. `apps/backend`: the telemetry extractor and artifact copier; `pnpm sessions export` and
   `pnpm sessions import` with `--json`, dry-run and the verification report.
3. Round trip: export the nine-session set from the operator store and import it into a fresh data
   directory; the acceptance compares 98 journal hashes, the nine session ids, and 183 traces /
   29,405 spans.
4. Retire the one-off scripts (`build-bundle.ts`, `export-telemetry.ts`, `hash-bundle.ts`) and make
   the reset runbook point at the CLI.
5. Handoff: the user-facing design (rail export, Settings import, progress, refusal text, sharing)
   consumes steps 1–3 unchanged; it is written after this base is approved.

## Verification Plan

- Unit: closure includes every creator; refuses an unknown root, a missing creator, a tombstoned
  creator; manifest round-trips; version and hash mismatches refuse by code.
- Integration: export → import into a fresh store → open; journal hashes, session ids, entry counts
  and telemetry span counts equal the manifest; `pnpm sessions inspect` clean.
- Negative: import under a live claim; a registry-less target; a bundle with one journal removed; a
  task non-terminal at export (warning, not refusal).
- Gates: `vp check`, `vp run test`, `pnpm verify`.

## Risks and Mitigations

- **A bundle leaks secrets.** Transcripts hold tool output. The export report names the size and the
  files; question 7 decides the default.
- **Format drift.** Version 1 refuses unknown fields and a newer version; `verify` is the first step
  of every import.
- **Half-imported state.** Staging directory + rename + the existing tombstone ledger; a failure
  removes only what the import staged.
- **Telemetry growth.** A bundle's telemetry is bounded by its conversations; metrics stay host-wide.
- **Cwd drift.** Sessions keep their cwd; question 6 decides the target-machine rule.