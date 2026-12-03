# Migration manifest — draft preflight, no Gitea writes

- Frozen roadmap: [`b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md); git blob `63535bb29e7830d33bb794500a06e65ff042c54b`; current checkout HEAD at preflight: `95e9abce2ec99d8a8616fd23dbb94c2eafd7509c`.
- Source parse: rows under an `id | Work | Status | Source` table (including the one with Priority) plus `id | Limitation | Trigger` rows, which inherit residual state; the header/status-legend rows and prose are excluded. `B16-R1` is the one residual embedded in a four-column work table: its trigger is inside the status cell, so its body keeps that status and its design source instead of the three-column residual template. Markdown-relative links in the proposed issue body become pinned Gitea source links; wording stays unchanged.
- Counts: **98 distinct IDs** = **33 open** (15 ready + 10 needs-decision + 8 gated) + **65 closed** (`residual` label; dormant limitation, not a fixed issue). Sections: documentation/process 9, host/runtime 18, client 7, residuals 64 (plus B16-R1 in client).
- Gitea collision check at 2026-11-19 20:14 Asia/Jerusalem: `state=all&type=issues`, paginated, returned only Renovate Dependency Dashboard #41; zero matching stable IDs. Re-enumerate all states immediately before each import batch and handoff; this is not a reservation.
- Exceptional rows are deliberate, not sampling gaps: `R-PERF-1-A` keeps its B1-results-only completion rule (import closure is administrative and does not discharge it); `D2` and `WEB-1` start with source or diagnosis investigation, not implementation; `B16-R1` keeps the four-column status/source form. A full row-by-row reconciliation against every proposed body is still required before import; this draft is not that audit.
- This file is a frozen *proposal* for review, not a backlog and not an import receipt. No issue number or URL exists yet. The user chose closed `residual` issues on 2026-11-19. Creating then closing each residual is part of the later reviewed import, never a write by this preflight. Rebuild this manifest if that decision changes before approval.
- Import writes one durable receipt per ID to `import-receipts.jsonl` (exact title, body SHA-256, state, labels, create response, URL). A same-ID issue with divergent fields stops for user reconciliation; it is never adopted, edited or overwritten. The receipt format and ambiguous-create rule are in the [cutover runbook](cutover-runbook.md).
- Historical source resolution: `the round note` is the [archived 2026-11-05 decision record](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md); TEST-3 and COMPACT-1 have archived subject documents. The precise deeper citation remains **pending** for LOOP-2 (`sweep #2 record`), LSP-PAGE-1 and LSP-CI-1 (implementation run), D2 (`sweep record`) and WEB-1 (reset run). Their literal source label and pinned roadmap row remain readable; do not invent a missing note.

## Index

| ID | State label | Gitea state | Source line | Exact proposed title |
| --- | --- | --- | --- | --- |
| `TEST-3` | `gated` | `open` | 28 | TEST-3 — Move package tests into packages/*/tests/. No package has one today, and the move only pays with a… |
| `DEC-1` | `ready` | `open` | 29 | DEC-1 — A fresh non-adoption pass over the current docs/reference/dsh/ candidate sections, five per batch… |
| `B1` | `ready` | `open` | 30 | B1 — Present same-machine/frame-v1 host, Node and browser observations for the user's baseline/ceiling… |
| `B2` | `gated` | `open` | 31 | B2 — One measured host/Node fix, with its own design and before/after identity. |
| `B3` | `gated` | `open` | 32 | B3 — Measured client work, with its own design; no host/browser clock pairing or latest-receipt-only win. |
| `B4` | `gated` | `open` | 33 | B4 — Census-driven ownership decision/split. Record only user-approved paths, reasons and source commit… |
| `PERF-2-C05-A1` | `needs-decision` | `open` | 41 | PERF-2-C05-A1 — Decide whether a real-page known-delay calibration becomes acceptance work or remains a… |
| `PERF-2-C05-A2` | `needs-decision` | `open` | 42 | PERF-2-C05-A2 — Decide whether to retain raw CDP, narrow browser support/delivery, or consider a development-only… |
| `PERF-2-C05-A3` | `needs-decision` | `open` | 43 | PERF-2-C05-A3 — Decide whether to retain the selected six compatibility adapters, keep local helpers, or commission… |
| `B5` | `gated` | `open` | 52 | B5 — One pinned-Pi replacement, not an adoption sweep; the selected change requires its own design. |
| `COMPACT-1` | `gated` | `open` | 53 | COMPACT-1 — The remaining request-inspector fields, which need producer fields that do not exist yet. |
| `LOOP-2` | `ready` | `open` | 54 | LOOP-2 — Webhook ingress as a run trigger. |
| `LOOP-3` | `ready` | `open` | 55 | LOOP-3 — Timed ask_user_question with the continued-question contract: expiry returns pending, the question… |
| `DSR-D1` | `ready` | `open` | 56 | DSR-D1 — Adopt the full MCP client: @earendil-works/pi-mcp 1.5.2 as the sixth pinned package, stdio… |
| `DSR-D5` | `ready` | `open` | 57 | DSR-D5 — A shared team board for one subagent tree: root-owned tasks with CAS revisions, blockedBy and… |
| `LSP-CALL-1` | `ready` | `open` | 58 | LSP-CALL-1 — incomingCallHierarchy: the two-step call-hierarchy protocol (prepare, then incoming calls), its… |
| `LSP-PAGE-1` | `ready` | `open` | 59 | LSP-PAGE-1 — The Language server page cannot return the section to "no server" (a blank command refuses Save)… |
| `LSP-CI-1` | `ready` | `open` | 60 | LSP-CI-1 — Run the opt-in pnpm test:real-lsp lane in CI with a pinned vtsls, so a vtsls/tsserver version or… |
| `D7` | `ready` | `open` | 61 | D7 — Per-turn changed files at DSH parity: git tree ids and an object dir at both turn ends, whole-file… |
| `D9` | `needs-decision` | `open` | 62 | D9 — Delivered-file store and Open In: a no-sharp content-addressed store with its retention rule, plus… |
| `HERM-2` | `needs-decision` | `open` | 63 | HERM-2 — Decide whether Pi's agent-loop maxTurns needs a high backstop, and how a turn_limit end stays… |
| `EGM-2` | `needs-decision` | `open` | 64 | EGM-2 — Per-persona routing for definition-dispatched children. Per-definition model selection has shipped… |
| `EGM-3` | `needs-decision` | `open` | 65 | EGM-3 — Runtime definition registration: register the goldfish-explorer scout and write-capable worker… |
| `TT-3` | `gated` | `open` | 66 | TT-3 — A per-round aggregate tool-result budget: bound the sum of one round's results, not only each… |
| `STORE-1` | `ready` | `open` | 67 | STORE-1 — Journal-verified derived Pi SQLite checkpoint: authoritative journals, byte-continuous seals, one… |
| `IM-1` | `needs-decision` | `open` | 68 | IM-1 — Session export/import base: one versioned bundle (lineage + replay closure + the artifacts the… |
| `IM-2` | `needs-decision` | `open` | 69 | IM-2 — Complete delete: a hard delete also removes the deleted conversations' telemetry traces and the… |
| `D2` | `ready` | `open` | 75 | D2 — The turn-navigator rail. |
| `WEB-1` | `ready` | `open` | 76 | WEB-1 — A page opened while the host is still starting (a full store open takes tens of seconds) paints… |
| `B15` | `ready` | `open` | 77 | B15 — The file service and the rail Files tab: tree, bounded text/bytes read, watches and preview over… |
| `B16-R1` | `residual` | `closed` | 78 | B16-R1 — Orphaned wt-* branches and checkouts after a host crash or a failed directory commit; the reader… |
| `SETTINGS-PAGE-1` | `needs-decision` | `open` | 79 | SETTINGS-PAGE-1 — An editable catch-all Settings page: one page that edits every HostSettings section, with the apply… |
| `SETTINGS-GATE-1` | `ready` | `open` | 80 | SETTINGS-GATE-1 — Extend the rendered-control gate to the five Settings pages it does not cover (General, Agent loop… |
| `WD-1` | `gated` | `open` | 81 | WD-1 — Test the row-ink rule by comparison: render the transcript with option A (rows keep the body size… |
| `R-T6-A` | `residual` | `closed` | 97 | R-T6-A — A background pty-send job's output lags live PTY output by under one 50 ms pump interval; the bound… |
| `R-T6-B` | `residual` | `closed` | 98 | R-T6-B — terminal_send's running card still draws the foreground send block; only the settled arm uses the… |
| `R-J6-A` | `residual` | `closed` | 99 | R-J6-A — A durable job record carries no toolCall: { callId, rootCallId }, because the registry has no… |
| `R-T6-C` | `residual` | `closed` | 100 | R-T6-C — macOS is untested; the platform statement is the Node-26.13.0 CI artifacts and lanes, and pnpm… |
| `R-J6-C` | `residual` | `closed` | 101 | R-J6-C — The gateway/roster copy of progress is unit-level only; nothing drives a live job with a producer… |
| `R-J6-D` | `residual` | `closed` | 102 | R-J6-D — No cross-side type pin for the background send arm: the host's { kind: "background", jobId } shape… |
| `R-J6-E` | `residual` | `closed` | 103 | R-J6-E — A durable job row carries no output: the ring dies with the process and the complete-output spill… |
| `R-J6-F` | `residual` | `closed` | 104 | R-J6-F — A registration with no settlement (a hard crash) is not painted, because the host never invents a… |
| `AD1-R1` | `residual` | `closed` | 110 | AD1-R1 — A round-driven complete or block writes no wrap-up context entry. |
| `AD1-R3` | `residual` | `closed` | 111 | AD1-R3 — /goal accepts no attachments. |
| `AD1-R4` | `residual` | `closed` | 112 | AD1-R4 — The GoalBar has no composer command-input reference card. |
| `AD1-R5` | `residual` | `closed` | 113 | AD1-R5 — A round has no message clock; the Turn bracket still gives the duration. |
| `R-GOL-2-A` | `residual` | `closed` | 114 | R-GOL-2-A — A goal gate runs only under the auto preset. A goal created under ask runs no gate and reports a… |
| `AD2-C2` | `residual` | `closed` | 120 | AD2-C2 — Nested grandchild delegation and subtree wait were not exercised. |
| `AD2-C3` | `residual` | `closed` | 121 | AD2-C3 — The F6 queued-draft boundary race in the busy notice path is fixed in code but uncovered by the… |
| `AD2-C4` | `residual` | `closed` | 122 | AD2-C4 — Fork-reset document values were not independently exercised. |
| `AD2-C5` | `residual` | `closed` | 123 | AD2-C5 — The GUI residual: the header catalog, title lineage and the subagents page have no exercised… |
| `AD2-C6` | `residual` | `closed` | 124 | AD2-C6 — F3 at the real host composition was not exercised; only its wrapper unit test covers the manager… |
| `AD2-C7` | `residual` | `closed` | 125 | AD2-C7 — The F9 seeded-fork + output-cap combination was not exercised. |
| `AD2-F10` | `residual` | `closed` | 126 | AD2-F10 — A host-session-view token-meter range assertion fired in a verifier's real-harness probe in a forked… |
| `R-DEL-3-A` | `residual` | `closed` | 127 | R-DEL-3-A — A steer read after the settlement scan's 200-entry bound reads as missed, and missed wins over… |
| `SUBTOOL-1-R1` | `residual` | `closed` | 128 | SUBTOOL-1-R1 — Existing legacy children retain their old offer-only restrictions; startup does not migrate them to… |
| `SUBTOOL-1-R2` | `residual` | `closed` | 129 | SUBTOOL-1-R2 — Stored child removal lists cover the creation inventory, not registrations introduced by a later… |
| `R-TOK-1-A` | `residual` | `closed` | 138 | R-TOK-1-A — A conversation's roster total is its ledger as of the row's last read: the cold fill, or the last… |
| `R-CLI-2-A` | `residual` | `closed` | 144 | R-CLI-2-A — Log redaction is per entry: a secret split across two log calls survives, while a secret split… |
| `R-PS-4-A` | `residual` | `closed` | 145 | R-PS-4-A — The store-wide total includes compaction summarization spend and excludes tool spend, so it can… |
| `DSHP-10` | `residual` | `closed` | 151 | DSHP-10 — No host-side progress/phase nudge: a long turn can run silently. settings.progress is stream commit… |
| `DSHP-12` | `residual` | `closed` | 152 | DSHP-12 — An interrupt reason is not persisted in the child's own session log; a resumed child cannot be told… |
| `DSHP-13` | `residual` | `closed` | 153 | DSHP-13 — wait_agent does not observe inbox input: a user steer is delivered only at the next step boundary… |
| `DSHP-14` | `residual` | `closed` | 154 | DSHP-14 — A wait after a host restart (or after the 64-entry retention) answers unavailable even though the… |
| `DSR-2-R2` | `residual` | `closed` | 155 | DSR-2-R2 — Journal frames are written on commit and synced by flush() at run settlement and close, so an OS… |
| `R-SCH-1` | `residual` | `closed` | 164 | R-SCH-1 — Admission and root receipt are separate commits (at-least-once). Deterministic same-target request… |
| `R-SCH-2` | `residual` | `closed` | 165 | R-SCH-2 — A crash after creating a new_once session and before its reservation commit can leave an extra… |
| `R-SCH-3` | `residual` | `closed` | 166 | R-SCH-3 — Deleting the session carrying host-global documents is refused while any schedule rows exist… |
| `R-SCH-4` | `residual` | `closed` | 167 | R-SCH-4 — RRULE COUNT/search budgets and the documented grammar/cron OR refusal bound accepted timing; runtime… |
| `R-SD-1` | `residual` | `closed` | 173 | R-SD-1 — A live task row in a surviving journal keeps a delete refused; there is no supported in-app… |
| `R-SD-2` | `residual` | `closed` | 174 | R-SD-2 — A refused delete can leave the lineage stopped because the wire stops activity before the storage… |
| `R-SD-3` | `residual` | `closed` | 175 | R-SD-3 — Host-global carrier documents and journals refused at open are outside the storage reference maps… |
| `R-QW5-A` | `residual` | `closed` | 184 | R-QW5-A — The rail's groups are derived from the whole Directory.sessions array on every render… |
| `R-WEB-1` | `residual` | `closed` | 193 | R-WEB-1 — The destination blocklist checks the addresses DNS returns before Node's global fetch, which… |
| `R-TR-1` | `residual` | `closed` | 199 | R-TR-1 — ChatProcessGroup's no-summary fallback composes Process · N steps by string concatenation, so a… |
| `R-TR-2` | `residual` | `closed` | 200 | R-TR-2 — A subtool row carries no start instant, so the timed canvas places no subtool. New executed calls… |
| `R-CR-2-A` | `residual` | `closed` | 206 | R-CR-2-A — A session handle that never opens leaves the composer cleared with only the next-Enter refusal as… |
| `K1-R1` | `residual` | `closed` | 212 | K1-R1 — A test that awaits an unref'd product timer passes on Node 26.13.0 and is cancelled below the… |
| `K1-R2` | `residual` | `closed` | 213 | K1-R2 — Journal readers must walk Zstandard frames; decompressZstdFrames is the one helper that knows it. |
| `K1-R3` | `residual` | `closed` | 214 | K1-R3 — The journal waits use 8 s deadlines; the suite takes about 64 s, so the margin is large but finite. |
| `TC-R1` | `residual` | `closed` | 220 | TC-R1 — The model-facing read/write/edit/bash schemas are transcribed by hand in… |
| `R-LSP-1` | `residual` | `closed` | 226 | R-LSP-1 — Tool presence is fixed at host open. A host that opened with no language server advertises no lsp… |
| `R-LSP-2` | `residual` | `closed` | 227 | R-LSP-2 — Every query settles per query: it waits for the initialize handshake plus any active $/progress… |
| `R-LSP-3` | `residual` | `closed` | 228 | R-LSP-3 — The operational log ring is process-local and bounded (200 entries/64 KiB of UTF-8); a host close or… |
| `R-LSP-4` | `residual` | `closed` | 229 | R-LSP-4 — lsp.warm accepts any directory the host can resolve, not only a registered workspace, and starts the… |
| `R-LSP-5` | `residual` | `closed` | 230 | R-LSP-5 — Status, warm, restart and log are not serialized with a Settings save. A save that replaces the live… |
| `R-LSP-6` | `residual` | `closed` | 231 | R-LSP-6 — The Language server page keeps one busy flag: a slow warm disables Restart, Refresh and Log until it… |
| `R-PERF-1-A` | `residual` | `closed` | 241 | R-PERF-1-A — Optional host attempt instrumentation, report-only Node operations and valid maintenance-window… |
| `R-PERF-1-B` | `residual` | `closed` | 242 | R-PERF-1-B — The context projection still walks the harness's active-context surface per frame (about 0.3 ms at… |
| `R-PERF-2-A` | `residual` | `closed` | 243 | R-PERF-2-A — The browser lane's DOM quiet does not attribute display-paint timing. |
| `R-PERF-2-B` | `residual` | `closed` | 244 | R-PERF-2-B — One session/page does not establish multi-session interference or cold-open behavior across session… |
| `R-PERF-2-C` | `residual` | `closed` | 245 | R-PERF-2-C — JSON-view bytes and the raw Node-only 5 MiB tool input do not test encoded wire-cap capacity. |
| `R-PERF-2-D` | `residual` | `closed` | 246 | R-PERF-2-D — Burst/no-DOM receipt counts do not identify dropped wire frames. |
| `R-PERF-2-E` | `residual` | `closed` | 247 | R-PERF-2-E — Host attempts and browser receipts cannot be paired across clocks/populations. |
| `R-PERF-2-F` | `residual` | `closed` | 248 | R-PERF-2-F — Host attempt start does not measure append-to-attempt latency. |
| `R-T1-A` | `residual` | `closed` | 254 | R-T1-A — The backoff Pi executes has no jitter: its pinned retryDelayMs is deterministic exponential… |
| `R-CHORD-1` | `residual` | `closed` | 262 | R-CHORD-1 — Chord v2 announces a fixed 256-call window in its hello and queues calls past it instead of refusing… |
| `R-HERMES-SURVEY-1` | `residual` | `closed` | 263 | R-HERMES-SURVEY-1 — docs/reference/hermes/ still records its survey at the 1.5.0 tree, including its pin inventory and… |

## Exact proposed issues

### 01. TEST-3

- Section: 1. Documentation and process
- Frozen source line: 28
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: TEST-3 — Move package tests into packages/*/tests/. No package has one today, and the move only pays with a…
- Original status: `gated` (a build change)
- Original source: testing subject doc
- Original work/limitation: Move package tests into `packages/*/tests/`. No package has one today, and the move only pays with a build or project-reference change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Move package tests into `packages/*/tests/`. No package has one today, and the move only pays with a build or project-reference change.

## Original qualification / trigger

`gated` (a build change)

## Source

[Frozen roadmap row `TEST-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L28)
Original source: testing subject doc
Cited source: [Archived subject document](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/7e87e9be93c87b79cdfa1d0e17250b5e17cf75e3/docs/dsh/testing-docs-notes-conventions.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 02. DEC-1

- Section: 1. Documentation and process
- Frozen source line: 29
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: DEC-1 — A fresh non-adoption pass over the current docs/reference/dsh/ candidate sections, five per batch…
- Original status: `ready` (M)
- Original source: the round note
- Original work/limitation: A fresh non-adoption pass over the current `docs/reference/dsh/` candidate sections, five per batch. The old 105-id ledger retires with its deleted subject docs.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A fresh non-adoption pass over the current `docs/reference/dsh/` candidate sections, five per batch. The old 105-id ledger retires with its deleted subject docs.

## Original qualification / trigger

`ready` (M)

## Source

[Frozen roadmap row `DEC-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L29)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Start the stated scoped next step only. The `ready` label allows this next action, not implementation approval; if the step changes behavior, process or a shared contract, prepare a design and await user approval before implementation.
```

### 03. B1

- Section: 1. Documentation and process
- Frozen source line: 30
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: B1 — Present same-machine/frame-v1 host, Node and browser observations for the user's baseline/ceiling…
- Original status: `ready` (instruments and maintenance-window acceptance complete; user baseline review next)
- Original source: [frame-path acceptance](designs/2026-11-17-frame-path-and-ownership-baseline.md#maintenance-window-browser-acceptance)
- Original work/limitation: Present same-machine/frame-v1 host, Node and browser observations for the user's baseline/ceiling decision. Instruments and all-fixture browser acceptance have landed; record baseline run identity and the user's decision here, not a generated report. New endpoints remain report-only unless a separate reviewed change is commissioned; settle population/overlap/noise policy before any win claim.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Present same-machine/frame-v1 host, Node and browser observations for the user's baseline/ceiling decision. Instruments and all-fixture browser acceptance have landed; record baseline run identity and the user's decision here, not a generated report. New endpoints remain report-only unless a separate reviewed change is commissioned; settle population/overlap/noise policy before any win claim.

## Original qualification / trigger

`ready` (instruments and maintenance-window acceptance complete; user baseline review next)

## Source

[Frozen roadmap row `B1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L30)
Original source: [frame-path acceptance](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-frame-path-and-ownership-baseline.md#maintenance-window-browser-acceptance)

## Next allowed action

Present the recorded baseline observations and ask the user for the baseline/ceiling decision; do not claim a win without the stated interpretation policy.
```

### 04. B2

- Section: 1. Documentation and process
- Frozen source line: 31
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: B2 — One measured host/Node fix, with its own design and before/after identity.
- Original status: `gated` (B1 identifies a repeated expensive endpoint worth changing; user chooses it)
- Original source: frame-path design
- Original work/limitation: One measured host/Node fix, with its own design and before/after identity.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

One measured host/Node fix, with its own design and before/after identity.

## Original qualification / trigger

`gated` (B1 identifies a repeated expensive endpoint worth changing; user chooses it)

## Source

[Frozen roadmap row `B2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L31)
Original source: frame-path design
Cited source: [Frame-path design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-frame-path-and-ownership-baseline.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 05. B3

- Section: 1. Documentation and process
- Frozen source line: 32
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: B3 — Measured client work, with its own design; no host/browser clock pairing or latest-receipt-only win.
- Original status: `gated` (B1 shows repeatable burst-to-quiet cost, followed by React attribution audit)
- Original source: frame-path design
- Original work/limitation: Measured client work, with its own design; no host/browser clock pairing or latest-receipt-only win.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Measured client work, with its own design; no host/browser clock pairing or latest-receipt-only win.

## Original qualification / trigger

`gated` (B1 shows repeatable burst-to-quiet cost, followed by React attribution audit)

## Source

[Frozen roadmap row `B3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L32)
Original source: frame-path design
Cited source: [Frame-path design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-frame-path-and-ownership-baseline.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 06. B4

- Section: 1. Documentation and process
- Frozen source line: 33
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: B4 — Census-driven ownership decision/split. Record only user-approved paths, reasons and source commit…
- Original status: `gated` (explicit user-approved candidate; no candidate selected)
- Original source: frame-path design
- Original work/limitation: Census-driven ownership decision/split. Record only user-approved paths, reasons and source commit here; no candidate is approved by the printed facts alone, and finding no useful candidate is acceptable. A split needs its own design/behavior tests, not a performance baseline.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Census-driven ownership decision/split. Record only user-approved paths, reasons and source commit here; no candidate is approved by the printed facts alone, and finding no useful candidate is acceptable. A split needs its own design/behavior tests, not a performance baseline.

## Original qualification / trigger

`gated` (explicit user-approved candidate; no candidate selected)

## Source

[Frozen roadmap row `B4`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L33)
Original source: frame-path design
Cited source: [Frame-path design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-frame-path-and-ownership-baseline.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 07. PERF-2-C05-A1

- Section: 1. Documentation and process
- Frozen source line: 41
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: PERF-2-C05-A1 — Decide whether a real-page known-delay calibration becomes acceptance work or remains a…
- Original priority: P2
- Original status: `needs decision` (calibration scope)
- Original source: cycle 05 A-1
- Original work/limitation: Decide whether a real-page known-delay calibration becomes acceptance work or remains a baseline-interpretation advisory; compare timings and burst populations before performance claims.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Decide whether a real-page known-delay calibration becomes acceptance work or remains a baseline-interpretation advisory; compare timings and burst populations before performance claims.

## Original qualification / trigger

`needs decision` (calibration scope)

## Source

[Frozen roadmap row `PERF-2-C05-A1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L41)
Original source: cycle 05 A-1
Cited source: [Frame-path review, A-1](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/reviews/2026-11-17-frame-path-and-ownership-baseline/05/consolidated_review_report.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 08. PERF-2-C05-A2

- Section: 1. Documentation and process
- Frozen source line: 42
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: PERF-2-C05-A2 — Decide whether to retain raw CDP, narrow browser support/delivery, or consider a development-only…
- Original priority: P3
- Original status: `needs decision` (automation maintenance trade-off)
- Original source: cycle 05 A-2
- Original work/limitation: Decide whether to retain raw CDP, narrow browser support/delivery, or consider a development-only automation dependency; no dependency or platform change is authorized yet.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Decide whether to retain raw CDP, narrow browser support/delivery, or consider a development-only automation dependency; no dependency or platform change is authorized yet.

## Original qualification / trigger

`needs decision` (automation maintenance trade-off)

## Source

[Frozen roadmap row `PERF-2-C05-A2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L42)
Original source: cycle 05 A-2
Cited source: [Frame-path review, A-2](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/reviews/2026-11-17-frame-path-and-ownership-baseline/05/consolidated_review_report.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 09. PERF-2-C05-A3

- Section: 1. Documentation and process
- Frozen source line: 43
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: PERF-2-C05-A3 — Decide whether to retain the selected six compatibility adapters, keep local helpers, or commission…
- Original priority: P3
- Original status: `needs decision` (helper abstraction)
- Original source: cycle 05 A-3
- Original work/limitation: Decide whether to retain the selected six compatibility adapters, keep local helpers, or commission one compatible shared API; preserve all existing messages.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Decide whether to retain the selected six compatibility adapters, keep local helpers, or commission one compatible shared API; preserve all existing messages.

## Original qualification / trigger

`needs decision` (helper abstraction)

## Source

[Frozen roadmap row `PERF-2-C05-A3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L43)
Original source: cycle 05 A-3
Cited source: [Frame-path review, A-3](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/reviews/2026-11-17-frame-path-and-ownership-baseline/05/consolidated_review_report.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 10. B5

- Section: 2. Host runtime and capability
- Frozen source line: 52
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: B5 — One pinned-Pi replacement, not an adoption sweep; the selected change requires its own design.
- Original status: `gated` (evidence an existing pinned primitive removes a specific custom layer; user chooses it)
- Original source: frame-path design
- Original work/limitation: One pinned-Pi replacement, not an adoption sweep; the selected change requires its own design.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

One pinned-Pi replacement, not an adoption sweep; the selected change requires its own design.

## Original qualification / trigger

`gated` (evidence an existing pinned primitive removes a specific custom layer; user chooses it)

## Source

[Frozen roadmap row `B5`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L52)
Original source: frame-path design
Cited source: [Frame-path design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-frame-path-and-ownership-baseline.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 11. COMPACT-1

- Section: 2. Host runtime and capability
- Frozen source line: 53
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: COMPACT-1 — The remaining request-inspector fields, which need producer fields that do not exist yet.
- Original status: `gated` (the producer)
- Original source: compaction subject doc
- Original work/limitation: The remaining request-inspector fields, which need producer fields that do not exist yet.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The remaining request-inspector fields, which need producer fields that do not exist yet.

## Original qualification / trigger

`gated` (the producer)

## Source

[Frozen roadmap row `COMPACT-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L53)
Original source: compaction subject doc
Cited source: [Archived subject document](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/7e87e9be93c87b79cdfa1d0e17250b5e17cf75e3/docs/dsh/compaction.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 12. LOOP-2

- Section: 2. Host runtime and capability
- Frozen source line: 54
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: LOOP-2 — Webhook ingress as a run trigger.
- Original status: `ready` (needs its own plan)
- Original source: sweep #2 record
- Original work/limitation: Webhook ingress as a run trigger.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Webhook ingress as a run trigger.

## Original qualification / trigger

`ready` (needs its own plan)

## Source

[Frozen roadmap row `LOOP-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L54)
Original source: sweep #2 record

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 13. LOOP-3

- Section: 2. Host runtime and capability
- Frozen source line: 55
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: LOOP-3 — Timed ask_user_question with the continued-question contract: expiry returns pending, the question…
- Original status: `ready` (needs its own plan)
- Original source: the round note
- Original work/limitation: Timed `ask_user_question` with the continued-question contract: expiry returns `pending`, the question folds durably, and a late reply is a queued user message that settles it.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Timed `ask_user_question` with the continued-question contract: expiry returns `pending`, the question folds durably, and a late reply is a queued user message that settles it.

## Original qualification / trigger

`ready` (needs its own plan)

## Source

[Frozen roadmap row `LOOP-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L55)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 14. DSR-D1

- Section: 2. Host runtime and capability
- Frozen source line: 56
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: DSR-D1 — Adopt the full MCP client: @earendil-works/pi-mcp 1.5.2 as the sixth pinned package, stdio…
- Original status: `ready` (L, needs its own plan)
- Original source: the round note
- Original work/limitation: Adopt the full MCP client: `@earendil-works/pi-mcp` 1.5.2 as the sixth pinned package, stdio connections, resources and per-server prompt sections, `settings.mcp` with no editor and a Settings surface later. HTTP/SSE, elicitation, tasks and resource subscriptions stay out.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Adopt the full MCP client: `@earendil-works/pi-mcp` 1.5.2 as the sixth pinned package, stdio connections, resources and per-server prompt sections, `settings.mcp` with no editor and a Settings surface later. HTTP/SSE, elicitation, tasks and resource subscriptions stay out.

## Original qualification / trigger

`ready` (L, needs its own plan)

## Source

[Frozen roadmap row `DSR-D1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L56)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 15. DSR-D5

- Section: 2. Host runtime and capability
- Frozen source line: 57
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: DSR-D5 — A shared team board for one subagent tree: root-owned tasks with CAS revisions, blockedBy and…
- Original status: `ready` (L, needs its own plan)
- Original source: the round note
- Original work/limitation: A shared team board for one subagent tree: root-owned tasks with CAS revisions, `blockedBy` and advisory write scopes, four `team_task_*` tools and a board page; `send_message` widens from adjacency to any resident member.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A shared team board for one subagent tree: root-owned tasks with CAS revisions, `blockedBy` and advisory write scopes, four `team_task_*` tools and a board page; `send_message` widens from adjacency to any resident member.

## Original qualification / trigger

`ready` (L, needs its own plan)

## Source

[Frozen roadmap row `DSR-D5`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L57)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 16. LSP-CALL-1

- Section: 2. Host runtime and capability
- Frozen source line: 58
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: LSP-CALL-1 — incomingCallHierarchy: the two-step call-hierarchy protocol (prepare, then incoming calls), its…
- Original status: `ready` (M)
- Original source: the 2026-11-17 LSP design
- Original work/limitation: `incomingCallHierarchy`: the two-step call-hierarchy protocol (prepare, then incoming calls), its prepared-item fan-out, a result arm and a card. Deferred until a request whose shape needs callers.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`incomingCallHierarchy`: the two-step call-hierarchy protocol (prepare, then incoming calls), its prepared-item fan-out, a result arm and a card. Deferred until a request whose shape needs callers.

## Original qualification / trigger

`ready` (M)

## Source

[Frozen roadmap row `LSP-CALL-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L58)
Original source: the 2026-11-17 LSP design
Cited source: [LSP diagnostics/navigation design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-lsp-diagnostics-navigation.md)

## Next allowed action

Start the stated scoped next step only. The `ready` label allows this next action, not implementation approval; if the step changes behavior, process or a shared contract, prepare a design and await user approval before implementation.
```

### 17. LSP-PAGE-1

- Section: 2. Host runtime and capability
- Frozen source line: 59
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: LSP-PAGE-1 — The Language server page cannot return the section to "no server" (a blank command refuses Save)…
- Original status: `ready` (S)
- Original source: the 2026-11-17 LSP implementation run
- Original work/limitation: The Language server page cannot return the section to "no server" (a blank command refuses Save), and its Command placeholder is `vtsls`, which fails at the first query without `args: ["--stdio"]`; add a remove path and an argument hint or prefill.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The Language server page cannot return the section to "no server" (a blank command refuses Save), and its Command placeholder is `vtsls`, which fails at the first query without `args: ["--stdio"]`; add a remove path and an argument hint or prefill.

## Original qualification / trigger

`ready` (S)

## Source

[Frozen roadmap row `LSP-PAGE-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L59)
Original source: the 2026-11-17 LSP implementation run

## Next allowed action

Start the stated scoped next step only. The `ready` label allows this next action, not implementation approval; if the step changes behavior, process or a shared contract, prepare a design and await user approval before implementation.
```

### 18. LSP-CI-1

- Section: 2. Host runtime and capability
- Frozen source line: 60
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: LSP-CI-1 — Run the opt-in pnpm test:real-lsp lane in CI with a pinned vtsls, so a vtsls/tsserver version or…
- Original status: `ready` (M)
- Original source: the 2026-11-17 LSP implementation run
- Original work/limitation: Run the opt-in `pnpm test:real-lsp` lane in CI with a pinned vtsls, so a vtsls/tsserver version or response-shape drift fails automatically instead of depending on a manual run; the committed probe test reads fixed JSON and cannot catch it.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Run the opt-in `pnpm test:real-lsp` lane in CI with a pinned vtsls, so a vtsls/tsserver version or response-shape drift fails automatically instead of depending on a manual run; the committed probe test reads fixed JSON and cannot catch it.

## Original qualification / trigger

`ready` (M)

## Source

[Frozen roadmap row `LSP-CI-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L60)
Original source: the 2026-11-17 LSP implementation run

## Next allowed action

Start the stated scoped next step only. The `ready` label allows this next action, not implementation approval; if the step changes behavior, process or a shared contract, prepare a design and await user approval before implementation.
```

### 19. D7

- Section: 2. Host runtime and capability
- Frozen source line: 61
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: D7 — Per-turn changed files at DSH parity: git tree ids and an object dir at both turn ends, whole-file…
- Original status: `ready` (M–L, needs its own plan)
- Original source: the round note
- Original work/limitation: Per-turn changed files at DSH parity: git tree ids and an object dir at both turn ends, whole-file captures where git does not cover a path, bounded per-file hunks, and the turn card.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Per-turn changed files at DSH parity: git tree ids and an object dir at both turn ends, whole-file captures where git does not cover a path, bounded per-file hunks, and the turn card.

## Original qualification / trigger

`ready` (M–L, needs its own plan)

## Source

[Frozen roadmap row `D7`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L61)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 20. D9

- Section: 2. Host runtime and capability
- Frozen source line: 62
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: D9 — Delivered-file store and Open In: a no-sharp content-addressed store with its retention rule, plus…
- Original status: `needs decision` (needs its own design)
- Original source: [the archived bundle design](designs/2026-11-17-worktrees-attachments-open-in.md) (historical)
- Original work/limitation: Delivered-file store and Open In: a no-`sharp` content-addressed store with its retention rule, plus Open In. These need their own design, separate from the shipped worktree checkouts.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Delivered-file store and Open In: a no-`sharp` content-addressed store with its retention rule, plus Open In. These need their own design, separate from the shipped worktree checkouts.

## Original qualification / trigger

`needs decision` (needs its own design)

## Source

[Frozen roadmap row `D9`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L62)
Original source: [the archived bundle design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-17-worktrees-attachments-open-in.md) (historical)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 21. HERM-2

- Section: 2. Host runtime and capability
- Frozen source line: 63
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: HERM-2 — Decide whether Pi's agent-loop maxTurns needs a high backstop, and how a turn_limit end stays…
- Original status: `needs decision`
- Original source: [the Hermes agent-loop survey](reference/hermes/agent-loop-and-context.md)
- Original work/limitation: Decide whether Pi's agent-loop `maxTurns` needs a high backstop, and how a `turn_limit` end stays resumable (AL-2).

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Decide whether Pi's agent-loop `maxTurns` needs a high backstop, and how a `turn_limit` end stays resumable (AL-2).

## Original qualification / trigger

`needs decision`

## Source

[Frozen roadmap row `HERM-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L63)
Original source: [the Hermes agent-loop survey](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/reference/hermes/agent-loop-and-context.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 22. EGM-2

- Section: 2. Host runtime and capability
- Frozen source line: 64
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: EGM-2 — Per-persona routing for definition-dispatched children. Per-definition model selection has shipped…
- Original status: `needs decision`
- Original source: [the EGM child tool policy design](designs/2026-11-15-egm-child-tool-policy.md)
- Original work/limitation: Per-persona routing for definition-dispatched children. Per-definition model selection has shipped with an empty `scripts/egm/model-assignments.json`; evaluate a cheaper comprehension reviewer before committing assignments. Permission-preset routing remains undecided.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Per-persona routing for definition-dispatched children. Per-definition model selection has shipped with an empty `scripts/egm/model-assignments.json`; evaluate a cheaper comprehension reviewer before committing assignments. Permission-preset routing remains undecided.

## Original qualification / trigger

`needs decision`

## Source

[Frozen roadmap row `EGM-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L64)
Original source: [the EGM child tool policy design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-15-egm-child-tool-policy.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 23. EGM-3

- Section: 2. Host runtime and capability
- Frozen source line: 65
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: EGM-3 — Runtime definition registration: register the goldfish-explorer scout and write-capable worker…
- Original status: `needs decision`
- Original source: [the EGM child tool policy design](designs/2026-11-15-egm-child-tool-policy.md)
- Original work/limitation: Runtime definition registration: register the `goldfish-explorer` scout and write-capable worker personas for `/egm-bootstrap`.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Runtime definition registration: register the `goldfish-explorer` scout and write-capable worker personas for `/egm-bootstrap`.

## Original qualification / trigger

`needs decision`

## Source

[Frozen roadmap row `EGM-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L65)
Original source: [the EGM child tool policy design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-15-egm-child-tool-policy.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 24. TT-3

- Section: 2. Host runtime and capability
- Frozen source line: 66
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: TT-3 — A per-round aggregate tool-result budget: bound the sum of one round's results, not only each…
- Original status: `gated` (a Pi pre-commit round/root-call id on `ToolExecutionApi`, or a batch hook that may rewrite pending results)
- Original source: [hermes/tools-and-toolsets.md](reference/hermes/tools-and-toolsets.md)
- Original work/limitation: A per-round aggregate tool-result budget: bound the sum of one round's results, not only each result, spilling the largest first with a marker naming the artifact. Blocked: Pi exposes the round only in `afterTools`, after every result is committed, and `ToolExecutionApi` has no round id, so the boundary cannot see a round's results before they persist.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A per-round aggregate tool-result budget: bound the sum of one round's results, not only each result, spilling the largest first with a marker naming the artifact. Blocked: Pi exposes the round only in `afterTools`, after every result is committed, and `ToolExecutionApi` has no round id, so the boundary cannot see a round's results before they persist.

## Original qualification / trigger

`gated` (a Pi pre-commit round/root-call id on `ToolExecutionApi`, or a batch hook that may rewrite pending results)

## Source

[Frozen roadmap row `TT-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L66)
Original source: [hermes/tools-and-toolsets.md](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/reference/hermes/tools-and-toolsets.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 25. STORE-1

- Section: 2. Host runtime and capability
- Frozen source line: 67
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: STORE-1 — Journal-verified derived Pi SQLite checkpoint: authoritative journals, byte-continuous seals, one…
- Original status: `ready` (revised design approved; begin P1, retain feasibility/conformance/timing gates and explicit lifecycle acceptance)
- Original source: [startup replay](designs/2026-11-19-startup-replay.md), [cycle-01 dispositions](designs/reviews/2026-11-19-startup-replay/01/resolution.md)
- Original work/limitation: Journal-verified derived Pi SQLite checkpoint: authoritative journals, byte-continuous seals, one verified cache-only downgrade, reserved disk headroom, and reusable copy-only startup measurements. Each of five clean starts must meet ≤10 s large / ≤7 s small; lifecycle measurements require user acceptance.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Journal-verified derived Pi SQLite checkpoint: authoritative journals, byte-continuous seals, one verified cache-only downgrade, reserved disk headroom, and reusable copy-only startup measurements. Each of five clean starts must meet ≤10 s large / ≤7 s small; lifecycle measurements require user acceptance.

## Original qualification / trigger

`ready` (revised design approved; begin P1, retain feasibility/conformance/timing gates and explicit lifecycle acceptance)

## Source

[Frozen roadmap row `STORE-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L67)
Original source: [startup replay](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-19-startup-replay.md), [cycle-01 dispositions](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/reviews/2026-11-19-startup-replay/01/resolution.md)

## Next allowed action

Begin P1 under the approved startup-replay design; preserve its feasibility, conformance, timing and lifecycle acceptance gates.
```

### 26. IM-1

- Section: 2. Host runtime and capability
- Frozen source line: 68
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: IM-1 — Session export/import base: one versioned bundle (lineage + replay closure + the artifacts the…
- Original status: `needs decision` (bundle scope, packaging, telemetry, pins and secrets policy)
- Original source: [session export and import](designs/2026-11-19-session-export-import.md)
- Original work/limitation: Session export/import base: one versioned bundle (lineage + replay closure + the artifacts the transcripts name + the conversations' telemetry traces + pin order) with an export that proves the journals replay and an import that admits it under the single-writer claim and restores pins. Operator CLI first; the page and sharing capability is a later design that consumes this base unchanged.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Session export/import base: one versioned bundle (lineage + replay closure + the artifacts the transcripts name + the conversations' telemetry traces + pin order) with an export that proves the journals replay and an import that admits it under the single-writer claim and restores pins. Operator CLI first; the page and sharing capability is a later design that consumes this base unchanged.

## Original qualification / trigger

`needs decision` (bundle scope, packaging, telemetry, pins and secrets policy)

## Source

[Frozen roadmap row `IM-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L68)
Original source: [session export and import](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-19-session-export-import.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 27. IM-2

- Section: 2. Host runtime and capability
- Frozen source line: 69
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: IM-2 — Complete delete: a hard delete also removes the deleted conversations' telemetry traces and the…
- Original status: `needs decision` (delete ownership policy)
- Original source: [delete references](designs/2026-11-15-session-delete-references.md), the 2026-11-19 prune run
- Original work/limitation: Complete delete: a hard delete also removes the deleted conversations' telemetry traces and the artifacts their transcripts name, and a set-level delete clears the document-writer refusals the current rule reports; it reuses IM-1's ownership closure. Needs its own design after IM-1.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Complete delete: a hard delete also removes the deleted conversations' telemetry traces and the artifacts their transcripts name, and a set-level delete clears the document-writer refusals the current rule reports; it reuses IM-1's ownership closure. Needs its own design after IM-1.

## Original qualification / trigger

`needs decision` (delete ownership policy)

## Source

[Frozen roadmap row `IM-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L69)
Original source: [delete references](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-15-session-delete-references.md), the 2026-11-19 prune run

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 28. D2

- Section: 3. Client surface
- Frozen source line: 75
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: D2 — The turn-navigator rail.
- Original status: `ready`
- Original source: sweep record
- Original work/limitation: The turn-navigator rail.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The turn-navigator rail.

## Original qualification / trigger

`ready`

## Source

[Frozen roadmap row `D2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L75)
Original source: sweep record

## Next allowed action

Before any implementation, investigate the missing `sweep record` source and reconstruct the rail's scope from the pinned roadmap row; the one-line statement does not authorize a build. If the record cannot be found, the user decides the scope in a new design. This issue is ready for that investigation only, not for UI work.
```

### 29. WEB-1

- Section: 3. Client surface
- Frozen source line: 76
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: WEB-1 — A page opened while the host is still starting (a full store open takes tens of seconds) paints…
- Original status: `ready` (S)
- Original source: the 2026-11-19 reset run
- Original work/limitation: A page opened while the host is still starting (a full store open takes tens of seconds) paints blank and only recovers with a manual refresh; it should show the connecting state and attach by itself when the gateway comes up. Observed on the 2026-11-19 first run after the clean reinstall, with `pnpm selfdev` and the page opened before the backend finished opening the store. Diagnosis not started; the client's 15 s readiness deadline and its failure surface are the first suspects.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A page opened while the host is still starting (a full store open takes tens of seconds) paints blank and only recovers with a manual refresh; it should show the connecting state and attach by itself when the gateway comes up. Observed on the 2026-11-19 first run after the clean reinstall, with `pnpm selfdev` and the page opened before the backend finished opening the store. Diagnosis not started; the client's 15 s readiness deadline and its failure surface are the first suspects.

## Original qualification / trigger

`ready` (S)

## Source

[Frozen roadmap row `WEB-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L76)
Original source: the 2026-11-19 reset run

## Next allowed action

Start with diagnosis, not implementation: reproduce a page opened while the host opens its store, identify whether the client's 15 s readiness deadline or its failure surface causes the blank page, and record the evidence on this issue. The original `reset run` has no independently identified record, so the pinned roadmap row remains the source. If a fix changes behavior or a shared contract, prepare a design and await user approval.
```

### 30. B15

- Section: 3. Client surface
- Frozen source line: 77
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: B15 — The file service and the rail Files tab: tree, bounded text/bytes read, watches and preview over…
- Original status: `ready` (L, needs its own plan)
- Original source: the round note
- Original work/limitation: The file service and the rail Files tab: tree, bounded text/bytes read, watches and preview over `host-workspace`; the rail's closed tab set gains Files.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The file service and the rail Files tab: tree, bounded text/bytes read, watches and preview over `host-workspace`; the rail's closed tab set gains Files.

## Original qualification / trigger

`ready` (L, needs its own plan)

## Source

[Frozen roadmap row `B15`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L77)
Original source: the round note
Cited source: [Archived 2026-11-05 roadmap decisions round](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/098e4fb01f79b9cd476325c7a258048d388a9a3e/.agents/notes/implemented/feature/2026-11-05-roadmap-decisions-round.md)

## Next allowed action

Prepare its own design and request /egm-review and user approval before implementation.
```

### 31. B16-R1

- Section: 3. Client surface
- Frozen source line: 78
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: B16-R1 — Orphaned wt-* branches and checkouts after a host crash or a failed directory commit; the reader…
- Original status: `residual` (trigger: an unattributable `wt-*` branch or a pool checkout is reported)
- Original source: [the worktree control design](designs/2026-11-18-new-session-worktree.md)
- Original work/limitation: Orphaned `wt-*` branches and checkouts after a host crash or a failed directory commit; the reader removes one with `git worktree remove` and `git branch -D`.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Orphaned `wt-*` branches and checkouts after a host crash or a failed directory commit; the reader removes one with `git worktree remove` and `git branch -D`.

## Original qualification / trigger

`residual` (trigger: an unattributable `wt-*` branch or a pool checkout is reported)

## Source

[Frozen roadmap row `B16-R1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L78)
Original source: [the worktree control design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-18-new-session-worktree.md)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 32. SETTINGS-PAGE-1

- Section: 3. Client surface
- Frozen source line: 79
- State label: `needs-decision`
- Intended Gitea state: `open`
- Exact proposed title: SETTINGS-PAGE-1 — An editable catch-all Settings page: one page that edits every HostSettings section, with the apply…
- Original status: `needs decision` (needs its own design)
- Original source: [the settings coverage design](designs/2026-11-18-settings-ui-complete-coverage.md)
- Original work/limitation: An editable catch-all Settings page: one page that edits every `HostSettings` section, with the apply, cross-field and canonicalisation copy the purpose pages own today.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

An editable catch-all Settings page: one page that edits every `HostSettings` section, with the apply, cross-field and canonicalisation copy the purpose pages own today.

## Original qualification / trigger

`needs decision` (needs its own design)

## Source

[Frozen roadmap row `SETTINGS-PAGE-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L79)
Original source: [the settings coverage design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-18-settings-ui-complete-coverage.md)

## Next allowed action

Ask the user to resolve the named scope or policy choice; do not infer an answer or implement it.
```

### 33. SETTINGS-GATE-1

- Section: 3. Client surface
- Frozen source line: 80
- State label: `ready`
- Intended Gitea state: `open`
- Exact proposed title: SETTINGS-GATE-1 — Extend the rendered-control gate to the five Settings pages it does not cover (General, Agent loop…
- Original status: `ready` (S)
- Original source: [the settings coverage design](designs/2026-11-18-settings-ui-complete-coverage.md)
- Original work/limitation: Extend the rendered-control gate to the five Settings pages it does not cover (General, Agent loop, Subagents, Shell, Language server): add `field` to their rows and a literal expected path list per page, including the LSP page's five leaves inside its `<details>` block.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Extend the rendered-control gate to the five Settings pages it does not cover (General, Agent loop, Subagents, Shell, Language server): add `field` to their rows and a literal expected path list per page, including the LSP page's five leaves inside its `<details>` block.

## Original qualification / trigger

`ready` (S)

## Source

[Frozen roadmap row `SETTINGS-GATE-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L80)
Original source: [the settings coverage design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-18-settings-ui-complete-coverage.md)

## Next allowed action

Start the stated scoped next step only. The `ready` label allows this next action, not implementation approval; if the step changes behavior, process or a shared contract, prepare a design and await user approval before implementation.
```

### 34. WD-1

- Section: 3. Client surface
- Frozen source line: 81
- State label: `gated`
- Intended Gitea state: `open`
- Exact proposed title: WD-1 — Test the row-ink rule by comparison: render the transcript with option A (rows keep the body size…
- Original status: `gated` (the shipped tier has been read in a real session)
- Original source: [the work-details parity design](designs/2026-11-18-work-details-parity.md)
- Original work/limitation: Test the row-ink rule by comparison: render the transcript with option A (rows keep the body size and rely on ink alone, one Catppuccin step under the reply) beside the shipped secondary row tier, and keep whichever the reader prefers. The shipped tier adds `--da-text-row`; A needs no token.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Test the row-ink rule by comparison: render the transcript with option A (rows keep the body size and rely on ink alone, one Catppuccin step under the reply) beside the shipped secondary row tier, and keep whichever the reader prefers. The shipped tier adds `--da-text-row`; A needs no token.

## Original qualification / trigger

`gated` (the shipped tier has been read in a real session)

## Source

[Frozen roadmap row `WD-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L81)
Original source: [the work-details parity design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-18-work-details-parity.md)

## Next allowed action

Wait for the named prerequisite; report evidence when it occurs. Do not start speculative implementation.
```

### 35. R-T6-A

- Section: 5. Residuals with their trigger
- Frozen source line: 97
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-T6-A — A background pty-send job's output lags live PTY output by under one 50 ms pump interval; the bound…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A background `pty-send` job's output lags live PTY output by under one 50 ms pump interval; the bound is by construction, not measured.
- Original trigger: A product claim or report about live job-output freshness.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A background `pty-send` job's output lags live PTY output by under one 50 ms pump interval; the bound is by construction, not measured.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A product claim or report about live job-output freshness.

## Source

[Frozen roadmap row `R-T6-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L97)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 36. R-T6-B

- Section: 5. Residuals with their trigger
- Frozen source line: 98
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-T6-B — terminal_send's running card still draws the foreground send block; only the settled arm uses the…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `terminal_send`'s running card still draws the foreground send block; only the settled arm uses the started-job receipt.
- Original trigger: The `presentCall` or `presentationMeta` seam, or a decision to decode committed call arguments on the client.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`terminal_send`'s running card still draws the foreground send block; only the settled arm uses the started-job receipt.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The `presentCall` or `presentationMeta` seam, or a decision to decode committed call arguments on the client.

## Source

[Frozen roadmap row `R-T6-B`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L98)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 37. R-J6-A

- Section: 5. Residuals with their trigger
- Frozen source line: 99
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-J6-A — A durable job record carries no toolCall: { callId, rootCallId }, because the registry has no…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A durable job record carries no `toolCall: { callId, rootCallId }`, because the registry has no root-invocation concept for Code Mode sub-calls.
- Original trigger: A consumer that pairs a job record to its tool row, or a PTC root-call decision.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A durable job record carries no `toolCall: { callId, rootCallId }`, because the registry has no root-invocation concept for Code Mode sub-calls.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A consumer that pairs a job record to its tool row, or a PTC root-call decision.

## Source

[Frozen roadmap row `R-J6-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L99)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 38. R-T6-C

- Section: 5. Residuals with their trigger
- Frozen source line: 100
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-T6-C — macOS is untested; the platform statement is the Node-26.13.0 CI artifacts and lanes, and pnpm…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: macOS is untested; the platform statement is the Node-26.13.0 CI artifacts and lanes, and `pnpm pty-smoke` is the local install/build smoke.
- Original trigger: A macOS runner or a macOS product claim.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

macOS is untested; the platform statement is the Node-26.13.0 CI artifacts and lanes, and `pnpm pty-smoke` is the local install/build smoke.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A macOS runner or a macOS product claim.

## Source

[Frozen roadmap row `R-T6-C`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L100)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 39. R-J6-C

- Section: 5. Residuals with their trigger
- Frozen source line: 101
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-J6-C — The gateway/roster copy of progress is unit-level only; nothing drives a live job with a producer…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The gateway/roster copy of `progress` is unit-level only; nothing drives a live job with a producer line through `SessionView` to the page.
- Original trigger: A producer line for jobs, or a page progress claim.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The gateway/roster copy of `progress` is unit-level only; nothing drives a live job with a producer line through `SessionView` to the page.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A producer line for jobs, or a page progress claim.

## Source

[Frozen roadmap row `R-J6-C`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L101)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 40. R-J6-D

- Section: 5. Residuals with their trigger
- Frozen source line: 102
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-J6-D — No cross-side type pin for the background send arm: the host's { kind: "background", jobId } shape…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: No cross-side type pin for the background send arm: the host's `{ kind: "background", jobId }` shape and the client decoder are pinned by separate fixtures, so a field rename would silently degrade the card.
- Original trigger: A wire shape change, or the next background-arm change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

No cross-side type pin for the background send arm: the host's `{ kind: "background", jobId }` shape and the client decoder are pinned by separate fixtures, so a field rename would silently degrade the card.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A wire shape change, or the next background-arm change.

## Source

[Frozen roadmap row `R-J6-D`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L102)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 41. R-J6-E

- Section: 5. Residuals with their trigger
- Frozen source line: 103
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-J6-E — A durable job row carries no output: the ring dies with the process and the complete-output spill…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A durable job row carries no output: the ring dies with the process and the complete-output spill file is a temp path removed at close, so a restarted host cannot disclose a settled job's bytes.
- Original trigger: A job-output-after-restart product decision or a durable spill-retention change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A durable job row carries no output: the ring dies with the process and the complete-output spill file is a temp path removed at close, so a restarted host cannot disclose a settled job's bytes.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A job-output-after-restart product decision or a durable spill-retention change.

## Source

[Frozen roadmap row `R-J6-E`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L103)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 42. R-J6-F

- Section: 5. Residuals with their trigger
- Frozen source line: 104
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-J6-F — A registration with no settlement (a hard crash) is not painted, because the host never invents a…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A registration with no settlement (a hard crash) is not painted, because the host never invents a finish; the row appears only if the log later gains its settlement.
- Original trigger: A crash-repair decision or a report of missing history after a hard kill.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A registration with no settlement (a hard crash) is not painted, because the host never invents a finish; the row appears only if the log later gains its settlement.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A crash-repair decision or a report of missing history after a hard kill.

## Source

[Frozen roadmap row `R-J6-F`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L104)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Terminal and jobs (CP1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L93)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 43. AD1-R1

- Section: 5. Residuals with their trigger
- Frozen source line: 110
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD1-R1 — A round-driven complete or block writes no wrap-up context entry.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A round-driven complete or block writes no wrap-up context entry.
- Original trigger: A reasoned sourced-context admission inside a tool result.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A round-driven complete or block writes no wrap-up context entry.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reasoned sourced-context admission inside a tool result.

## Source

[Frozen roadmap row `AD1-R1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L110)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Goals (AD1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L106)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 44. AD1-R3

- Section: 5. Residuals with their trigger
- Frozen source line: 111
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD1-R3 — /goal accepts no attachments.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `/goal` accepts no attachments.
- Original trigger: A wire attachment arm for the command.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`/goal` accepts no attachments.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A wire attachment arm for the command.

## Source

[Frozen roadmap row `AD1-R3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L111)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Goals (AD1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L106)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 45. AD1-R4

- Section: 5. Residuals with their trigger
- Frozen source line: 112
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD1-R4 — The GoalBar has no composer command-input reference card.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The GoalBar has no composer command-input reference card.
- Original trigger: A user-text rule seat.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The GoalBar has no composer command-input reference card.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A user-text rule seat.

## Source

[Frozen roadmap row `AD1-R4`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L112)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Goals (AD1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L106)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 46. AD1-R5

- Section: 5. Residuals with their trigger
- Frozen source line: 113
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD1-R5 — A round has no message clock; the Turn bracket still gives the duration.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A round has no message clock; the Turn bracket still gives the duration.
- Original trigger: A host-session round-submission seam.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A round has no message clock; the Turn bracket still gives the duration.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A host-session round-submission seam.

## Source

[Frozen roadmap row `AD1-R5`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L113)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Goals (AD1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L106)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 47. R-GOL-2-A

- Section: 5. Residuals with their trigger
- Frozen source line: 114
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-GOL-2-A — A goal gate runs only under the auto preset. A goal created under ask runs no gate and reports a…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A goal gate runs only under the `auto` preset. A goal created under `ask` runs no gate and reports a typed `refused` instruction each round; the operator must switch the preset or accept the failure text.
- Original trigger: A gate requested under `ask`, or a preset selector for a goal.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A goal gate runs only under the `auto` preset. A goal created under `ask` runs no gate and reports a typed `refused` instruction each round; the operator must switch the preset or accept the failure text.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A gate requested under `ask`, or a preset selector for a goal.

## Source

[Frozen roadmap row `R-GOL-2-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L114)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Goals (AD1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L106)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 48. AD2-C2

- Section: 5. Residuals with their trigger
- Frozen source line: 120
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C2 — Nested grandchild delegation and subtree wait were not exercised.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Nested grandchild delegation and subtree wait were not exercised.
- Original trigger: The next change to depth or subtree wait.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Nested grandchild delegation and subtree wait were not exercised.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to depth or subtree wait.

## Source

[Frozen roadmap row `AD2-C2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L120)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 49. AD2-C3

- Section: 5. Residuals with their trigger
- Frozen source line: 121
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C3 — The F6 queued-draft boundary race in the busy notice path is fixed in code but uncovered by the…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The F6 queued-draft boundary race in the busy notice path is fixed in code but uncovered by the delivery tests.
- Original trigger: The next change to notice delivery.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The F6 queued-draft boundary race in the busy notice path is fixed in code but uncovered by the delivery tests.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to notice delivery.

## Source

[Frozen roadmap row `AD2-C3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L121)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 50. AD2-C4

- Section: 5. Residuals with their trigger
- Frozen source line: 122
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C4 — Fork-reset document values were not independently exercised.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Fork-reset document values were not independently exercised.
- Original trigger: The next change to fork seeding.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Fork-reset document values were not independently exercised.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to fork seeding.

## Source

[Frozen roadmap row `AD2-C4`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L122)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 51. AD2-C5

- Section: 5. Residuals with their trigger
- Frozen source line: 123
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C5 — The GUI residual: the header catalog, title lineage and the subagents page have no exercised…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The GUI residual: the header catalog, title lineage and the subagents page have no exercised end-to-end test and no GUI screenshot. The session usage totals change extended the catalog component tests (rows, both menus, accessible names, the two-row column), so the exercised-test half is discharged; the screenshot half stays.
- Original trigger: The next change to the subagent header surface after the session usage totals change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The GUI residual: the header catalog, title lineage and the subagents page have no exercised end-to-end test and no GUI screenshot. The session usage totals change extended the catalog component tests (rows, both menus, accessible names, the two-row column), so the exercised-test half is discharged; the screenshot half stays.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to the subagent header surface after the session usage totals change.

## Source

[Frozen roadmap row `AD2-C5`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L123)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 52. AD2-C6

- Section: 5. Residuals with their trigger
- Frozen source line: 124
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C6 — F3 at the real host composition was not exercised; only its wrapper unit test covers the manager…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: F3 at the real host composition was not exercised; only its wrapper unit test covers the manager path.
- Original trigger: The next change to subagent composition.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

F3 at the real host composition was not exercised; only its wrapper unit test covers the manager path.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to subagent composition.

## Source

[Frozen roadmap row `AD2-C6`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L124)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 53. AD2-C7

- Section: 5. Residuals with their trigger
- Frozen source line: 125
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-C7 — The F9 seeded-fork + output-cap combination was not exercised.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The F9 seeded-fork + output-cap combination was not exercised.
- Original trigger: The next change to fork seeding or output capacity.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The F9 seeded-fork + output-cap combination was not exercised.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next change to fork seeding or output capacity.

## Source

[Frozen roadmap row `AD2-C7`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L125)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 54. AD2-F10

- Section: 5. Residuals with their trigger
- Frozen source line: 126
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: AD2-F10 — A host-session-view token-meter range assertion fired in a verifier's real-harness probe in a forked…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A `host-session-view` token-meter range assertion fired in a verifier's real-harness probe in a forked flow; it is attributed to no batch and no suite covers it.
- Original trigger: A reproduction, or the next token-meter change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A `host-session-view` token-meter range assertion fired in a verifier's real-harness probe in a forked flow; it is attributed to no batch and no suite covers it.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reproduction, or the next token-meter change.

## Source

[Frozen roadmap row `AD2-F10`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L126)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 55. R-DEL-3-A

- Section: 5. Residuals with their trigger
- Frozen source line: 127
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-DEL-3-A — A steer read after the settlement scan's 200-entry bound reads as missed, and missed wins over…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A steer read after the settlement scan's 200-entry bound reads as missed, and missed wins over consumed for a multi-steer activation.
- Original trigger: A reported false `missed` steer.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A steer read after the settlement scan's 200-entry bound reads as missed, and missed wins over consumed for a multi-steer activation.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reported false `missed` steer.

## Source

[Frozen roadmap row `R-DEL-3-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L127)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 56. SUBTOOL-1-R1

- Section: 5. Residuals with their trigger
- Frozen source line: 128
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: SUBTOOL-1-R1 — Existing legacy children retain their old offer-only restrictions; startup does not migrate them to…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Existing legacy children retain their old offer-only restrictions; startup does not migrate them to composition removals. See [the child tool removal design](designs/2026-11-16-child-tool-removal.md).
- Original trigger: A request for hard-removal guarantees on an existing legacy child rather than a fresh delegation.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Existing legacy children retain their old offer-only restrictions; startup does not migrate them to composition removals. See [the child tool removal design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-16-child-tool-removal.md).

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A request for hard-removal guarantees on an existing legacy child rather than a fresh delegation.

## Source

[Frozen roadmap row `SUBTOOL-1-R1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L128)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 57. SUBTOOL-1-R2

- Section: 5. Residuals with their trigger
- Frozen source line: 129
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: SUBTOOL-1-R2 — Stored child removal lists cover the creation inventory, not registrations introduced by a later…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Stored child removal lists cover the creation inventory, not registrations introduced by a later host version. Fresh delegation recalculates the arm. See [the child tool removal design](designs/2026-11-16-child-tool-removal.md).
- Original trigger: A request to keep an existing child's policy arm closed across tool-inventory growth without fresh delegation.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Stored child removal lists cover the creation inventory, not registrations introduced by a later host version. Fresh delegation recalculates the arm. See [the child tool removal design](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/designs/2026-11-16-child-tool-removal.md).

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A request to keep an existing child's policy arm closed across tool-inventory growth without fresh delegation.

## Source

[Frozen roadmap row `SUBTOOL-1-R2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L129)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Subagents (AD2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L116)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 58. R-TOK-1-A

- Section: 5. Residuals with their trigger
- Frozen source line: 138
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-TOK-1-A — A conversation's roster total is its ledger as of the row's last read: the cold fill, or the last…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A conversation's roster total is its ledger as of the row's last read: the cold fill, or the last settle or repair. A running conversation shows the total from before its current run until that boundary; there is no per-entry invalidation of the summary memo and no per-session usage feed.
- Original trigger: A product ask for live in-run growth.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A conversation's roster total is its ledger as of the row's last read: the cold fill, or the last settle or repair. A running conversation shows the total from before its current run until that boundary; there is no per-entry invalidation of the summary memo and no per-session usage feed.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A product ask for live in-run growth.

## Source

[Frozen roadmap row `R-TOK-1-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L138)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Session usage totals (TOK-1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L131)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 59. R-CLI-2-A

- Section: 5. Residuals with their trigger
- Frozen source line: 144
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-CLI-2-A — Log redaction is per entry: a secret split across two log calls survives, while a secret split…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Log redaction is per entry: a secret split across two log calls survives, while a secret split across one command's output chunks does not.
- Original trigger: A redaction audit.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Log redaction is per entry: a secret split across two log calls survives, while a secret split across one command's output chunks does not.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A redaction audit.

## Source

[Frozen roadmap row `R-CLI-2-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L144)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Operator CLI and usage (CLI, PS)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L140)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 60. R-PS-4-A

- Section: 5. Residuals with their trigger
- Frozen source line: 145
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PS-4-A — The store-wide total includes compaction summarization spend and excludes tool spend, so it can…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The store-wide total includes compaction summarization spend and excludes tool spend, so it can exceed the sum of the page's per-session usage pills.
- Original trigger: A user report of a mismatch.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The store-wide total includes compaction summarization spend and excludes tool spend, so it can exceed the sum of the page's per-session usage pills.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A user report of a mismatch.

## Source

[Frozen roadmap row `R-PS-4-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L145)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Operator CLI and usage (CLI, PS)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L140)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 61. DSHP-10

- Section: 5. Residuals with their trigger
- Frozen source line: 151
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: DSHP-10 — No host-side progress/phase nudge: a long turn can run silently. settings.progress is stream commit…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: No host-side progress/phase nudge: a long turn can run silently. `settings.progress` is stream commit cadence, and DSH has no nudge either (durable's new prompt guidance is the only lever).
- Original trigger: A reported long silent turn (for example >5–10 minutes of tool work with no plan/status update) or a user complaint that the agent went quiet.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

No host-side progress/phase nudge: a long turn can run silently. `settings.progress` is stream commit cadence, and DSH has no nudge either (durable's new prompt guidance is the only lever).

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reported long silent turn (for example >5–10 minutes of tool work with no plan/status update) or a user complaint that the agent went quiet.

## Source

[Frozen roadmap row `DSHP-10`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L151)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [DSH parity and the 2026-11-05 session review](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L147)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 62. DSHP-12

- Section: 5. Residuals with their trigger
- Frozen source line: 152
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: DSHP-12 — An interrupt reason is not persisted in the child's own session log; a resumed child cannot be told…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: An interrupt reason is not persisted in the child's own session log; a resumed child cannot be told why it was stopped, and the parent notice's text and `data` are the only copies.
- Original trigger: A child-side "why was I stopped" read, or the next change to the child session header/documents.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

An interrupt reason is not persisted in the child's own session log; a resumed child cannot be told why it was stopped, and the parent notice's text and `data` are the only copies.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A child-side "why was I stopped" read, or the next change to the child session header/documents.

## Source

[Frozen roadmap row `DSHP-12`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L152)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [DSH parity and the 2026-11-05 session review](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L147)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 63. DSHP-13

- Section: 5. Residuals with their trigger
- Frozen source line: 153
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: DSHP-13 — wait_agent does not observe inbox input: a user steer is delivered only at the next step boundary…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `wait_agent` does not observe inbox input: a user steer is delivered only at the next step boundary after the wait, so a long wait can delay the reader's correction.
- Original trigger: A reported user steer blocked behind a wait.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`wait_agent` does not observe inbox input: a user steer is delivered only at the next step boundary after the wait, so a long wait can delay the reader's correction.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reported user steer blocked behind a wait.

## Source

[Frozen roadmap row `DSHP-13`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L153)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [DSH parity and the 2026-11-05 session review](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L147)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 64. DSHP-14

- Section: 5. Residuals with their trigger
- Frozen source line: 154
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: DSHP-14 — A wait after a host restart (or after the 64-entry retention) answers unavailable even though the…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A wait after a host restart (or after the 64-entry retention) answers `unavailable` even though the child's closing message is in its own session log; the settlement notice is the only durable copy.
- Original trigger: A parent resuming a wait after a child settled across a restart.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A wait after a host restart (or after the 64-entry retention) answers `unavailable` even though the child's closing message is in its own session log; the settlement notice is the only durable copy.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A parent resuming a wait after a child settled across a restart.

## Source

[Frozen roadmap row `DSHP-14`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L154)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [DSH parity and the 2026-11-05 session review](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L147)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 65. DSR-2-R2

- Section: 5. Residuals with their trigger
- Frozen source line: 155
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: DSR-2-R2 — Journal frames are written on commit and synced by flush() at run settlement and close, so an OS…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Journal frames are written on commit and synced by `flush()` at run settlement and close, so an OS crash mid-run loses that run's frames since its last settlement; a process kill loses nothing. Per-frame fsync measured p95 4.7–6.9 ms but kept the suite flaky through a pi-durable `readOnLine` submission-wait race.
- Original trigger: The upstream race is fixed, or a report of a lost turn after power loss.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Journal frames are written on commit and synced by `flush()` at run settlement and close, so an OS crash mid-run loses that run's frames since its last settlement; a process kill loses nothing. Per-frame fsync measured p95 4.7–6.9 ms but kept the suite flaky through a pi-durable `readOnLine` submission-wait race.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The upstream race is fixed, or a report of a lost turn after power loss.

## Source

[Frozen roadmap row `DSR-2-R2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L155)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [DSH parity and the 2026-11-05 session review](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L147)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 66. R-SCH-1

- Section: 5. Residuals with their trigger
- Frozen source line: 164
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SCH-1 — Admission and root receipt are separate commits (at-least-once). Deterministic same-target request…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Admission and root receipt are separate commits (at-least-once). Deterministic same-target request IDs reduce, but do not prove absence of, duplicate prompts.
- Original trigger: A report of a duplicate scheduled prompt.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Admission and root receipt are separate commits (at-least-once). Deterministic same-target request IDs reduce, but do not prove absence of, duplicate prompts.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A report of a duplicate scheduled prompt.

## Source

[Frozen roadmap row `R-SCH-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L164)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Scheduler (DSR-D2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L157)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 67. R-SCH-2

- Section: 5. Residuals with their trigger
- Frozen source line: 165
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SCH-2 — A crash after creating a new_once session and before its reservation commit can leave an extra…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A crash after creating a new_once session and before its reservation commit can leave an extra session.
- Original trigger: A report of an extra or empty scheduled session after a crash.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A crash after creating a new_once session and before its reservation commit can leave an extra session.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A report of an extra or empty scheduled session after a crash.

## Source

[Frozen roadmap row `R-SCH-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L165)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Scheduler (DSR-D2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L157)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 68. R-SCH-3

- Section: 5. Residuals with their trigger
- Frozen source line: 166
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SCH-3 — Deleting the session carrying host-global documents is refused while any schedule rows exist…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Deleting the session carrying host-global documents is refused while any schedule rows exist. Storage does not relocate global documents during purge.
- Original trigger: A request to delete that carrier without first removing schedules; a crash-safe global-document relocation design.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Deleting the session carrying host-global documents is refused while any schedule rows exist. Storage does not relocate global documents during purge.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A request to delete that carrier without first removing schedules; a crash-safe global-document relocation design.

## Source

[Frozen roadmap row `R-SCH-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L166)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Scheduler (DSR-D2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L157)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 69. R-SCH-4

- Section: 5. Residuals with their trigger
- Frozen source line: 167
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SCH-4 — RRULE COUNT/search budgets and the documented grammar/cron OR refusal bound accepted timing; runtime…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: RRULE COUNT/search budgets and the documented grammar/cron OR refusal bound accepted timing; runtime search limits preserve the cursor and report instead of ending it.
- Original trigger: A legitimate schedule refused or unable to catch up within those bounds.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

RRULE COUNT/search budgets and the documented grammar/cron OR refusal bound accepted timing; runtime search limits preserve the cursor and report instead of ending it.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A legitimate schedule refused or unable to catch up within those bounds.

## Source

[Frozen roadmap row `R-SCH-4`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L167)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Scheduler (DSR-D2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L157)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 70. R-SD-1

- Section: 5. Residuals with their trigger
- Frozen source line: 173
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SD-1 — A live task row in a surviving journal keeps a delete refused; there is no supported in-app…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A live task row in a surviving journal keeps a delete refused; there is no supported in-app settlement path, and the blocker does not name the journal that holds the row.
- Original trigger: A supported settle/interrupt operation, or a user request to delete such a lineage.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A live task row in a surviving journal keeps a delete refused; there is no supported in-app settlement path, and the blocker does not name the journal that holds the row.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A supported settle/interrupt operation, or a user request to delete such a lineage.

## Source

[Frozen roadmap row `R-SD-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L173)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Session delete (B13)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L169)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 71. R-SD-2

- Section: 5. Residuals with their trigger
- Frozen source line: 174
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SD-2 — A refused delete can leave the lineage stopped because the wire stops activity before the storage…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A refused delete can leave the lineage stopped because the wire stops activity before the storage guard runs.
- Original trigger: A delete-admission preflight design, or a report of stopped work after a refusal.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A refused delete can leave the lineage stopped because the wire stops activity before the storage guard runs.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A delete-admission preflight design, or a report of stopped work after a refusal.

## Source

[Frozen roadmap row `R-SD-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L174)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Session delete (B13)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L169)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 72. R-SD-3

- Section: 5. Residuals with their trigger
- Frozen source line: 175
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-SD-3 — Host-global carrier documents and journals refused at open are outside the storage reference maps…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Host-global carrier documents and journals refused at open are outside the storage reference maps; the scheduler and the repair verbs stay their owners.
- Original trigger: A carrier delete the guard permits, or a repaired journal that reintroduces a missing referent.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Host-global carrier documents and journals refused at open are outside the storage reference maps; the scheduler and the repair verbs stay their owners.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A carrier delete the guard permits, or a repaired journal that reintroduces a missing referent.

## Source

[Frozen roadmap row `R-SD-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L175)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Session delete (B13)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L169)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 73. R-QW5-A

- Section: 5. Residuals with their trigger
- Frozen source line: 184
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-QW5-A — The rail's groups are derived from the whole Directory.sessions array on every render…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The rail's groups are derived from the whole `Directory.sessions` array on every render; `Directory.page` (cursor paging) is implemented and tested but unwired because it pages oldest-first while the rail paints newest-first, and the five-row watermark bounds the visible work.
- Original trigger: A measured rail frame cost, or a newest-first host page.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The rail's groups are derived from the whole `Directory.sessions` array on every render; `Directory.page` (cursor paging) is implemented and tested but unwired because it pages oldest-first while the rail paints newest-first, and the five-row watermark bounds the visible work.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A measured rail frame cost, or a newest-first host page.

## Source

[Frozen roadmap row `R-QW5-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L184)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Session rail (QW5)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L177)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 74. R-WEB-1

- Section: 5. Residuals with their trigger
- Frozen source line: 193
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-WEB-1 — The destination blocklist checks the addresses DNS returns before Node's global fetch, which…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The destination blocklist checks the addresses DNS returns before Node's global fetch, which resolves the name again; an answer that changes between the two lookups is not pinned to the checked address.
- Original trigger: A reported rebinding bypass, or a decision to pin the checked address in the transport.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The destination blocklist checks the addresses DNS returns before Node's global fetch, which resolves the name again; an answer that changes between the two lookups is not pinned to the checked address.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reported rebinding bypass, or a decision to pin the checked address in the transport.

## Source

[Frozen roadmap row `R-WEB-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L193)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Web fetch (D6)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L186)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 75. R-TR-1

- Section: 5. Residuals with their trigger
- Frozen source line: 199
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-TR-1 — ChatProcessGroup's no-summary fallback composes Process · N steps by string concatenation, so a…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `ChatProcessGroup`'s no-summary fallback composes `Process · N steps` by string concatenation, so a one-member group reads `1 steps`; the message list always supplies a summary, so the fallback is latent.
- Original trigger: A caller that renders `ChatProcessGroup` without a summary, or a summary gap in `buildGroupSummaries`.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`ChatProcessGroup`'s no-summary fallback composes `Process · N steps` by string concatenation, so a one-member group reads `1 steps`; the message list always supplies a summary, so the fallback is latent.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A caller that renders `ChatProcessGroup` without a summary, or a summary gap in `buildGroupSummaries`.

## Source

[Frozen roadmap row `R-TR-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L199)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Transcript rows](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L195)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 76. R-TR-2

- Section: 5. Residuals with their trigger
- Frozen source line: 200
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-TR-2 — A subtool row carries no start instant, so the timed canvas places no subtool. New executed calls…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A subtool row carries no start instant, so the timed canvas places no subtool. New executed calls retain the host-observed bounded result text/details; older calls and harness-generated failures without an execution observation still lack those fields.
- Original trigger: A per-call start producer, or a request to extend capture to harness-generated failures.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A subtool row carries no start instant, so the timed canvas places no subtool. New executed calls retain the host-observed bounded result text/details; older calls and harness-generated failures without an execution observation still lack those fields.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A per-call start producer, or a request to extend capture to harness-generated failures.

## Source

[Frozen roadmap row `R-TR-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L200)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Transcript rows](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L195)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 77. R-CR-2-A

- Section: 5. Residuals with their trigger
- Frozen source line: 206
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-CR-2-A — A session handle that never opens leaves the composer cleared with only the next-Enter refusal as…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A session handle that never opens leaves the composer cleared with only the next-Enter refusal as the signal; the "Not sent" notice renders only entries restored from storage. The dispatch is handle-bound, not a timeout, so a host hiccup that hangs acquisition leaves the words in the journal and the composer empty.
- Original trigger: A reported composer stuck after Send during a host hiccup.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A session handle that never opens leaves the composer cleared with only the next-Enter refusal as the signal; the "Not sent" notice renders only entries restored from storage. The dispatch is handle-bound, not a timeout, so a host hiccup that hangs acquisition leaves the words in the journal and the composer empty.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A reported composer stuck after Send during a host hiccup.

## Source

[Frozen roadmap row `R-CR-2-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L206)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Composer (CR-2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L202)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 78. K1-R1

- Section: 5. Residuals with their trigger
- Frozen source line: 212
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: K1-R1 — A test that awaits an unref'd product timer passes on Node 26.13.0 and is cancelled below the…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: A test that awaits an unref'd product timer passes on Node 26.13.0 and is cancelled below the supported floor; `holdEventLoop` names the pattern.
- Original trigger: A new timer-awaiting test.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

A test that awaits an unref'd product timer passes on Node 26.13.0 and is cancelled below the supported floor; `holdEventLoop` names the pattern.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A new timer-awaiting test.

## Source

[Frozen roadmap row `K1-R1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L212)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Node floor (K1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L208)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 79. K1-R2

- Section: 5. Residuals with their trigger
- Frozen source line: 213
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: K1-R2 — Journal readers must walk Zstandard frames; decompressZstdFrames is the one helper that knows it.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Journal readers must walk Zstandard frames; `decompressZstdFrames` is the one helper that knows it.
- Original trigger: A new journal reader.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Journal readers must walk Zstandard frames; `decompressZstdFrames` is the one helper that knows it.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A new journal reader.

## Source

[Frozen roadmap row `K1-R2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L213)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Node floor (K1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L208)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 80. K1-R3

- Section: 5. Residuals with their trigger
- Frozen source line: 214
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: K1-R3 — The journal waits use 8 s deadlines; the suite takes about 64 s, so the margin is large but finite.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The journal waits use 8 s deadlines; the suite takes about 64 s, so the margin is large but finite.
- Original trigger: A much slower runner.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The journal waits use 8 s deadlines; the suite takes about 64 s, so the margin is large but finite.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A much slower runner.

## Source

[Frozen roadmap row `K1-R3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L214)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Node floor (K1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L208)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 81. TC-R1

- Section: 5. Residuals with their trigger
- Frozen source line: 220
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: TC-R1 — The model-facing read/write/edit/bash schemas are transcribed by hand in…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The model-facing `read`/`write`/`edit`/`bash` schemas are transcribed by hand in `packages/host-tools/README.md`; a `pi-durable` bump can change them with nothing failing.
- Original trigger: The next `pi-durable` bump; the 1.5.0→1.5.2 bump re-checked the four files on 2026-11-11 and they were unchanged.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The model-facing `read`/`write`/`edit`/`bash` schemas are transcribed by hand in `packages/host-tools/README.md`; a `pi-durable` bump can change them with nothing failing.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next `pi-durable` bump; the 1.5.0→1.5.2 bump re-checked the four files on 2026-11-11 and they were unchanged.

## Source

[Frozen roadmap row `TC-R1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L220)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Tool contract (TC)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L216)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 82. R-LSP-1

- Section: 5. Residuals with their trigger
- Frozen source line: 226
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-1 — Tool presence is fixed at host open. A host that opened with no language server advertises no lsp…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Tool presence is fixed at host open. A host that opened with no language server advertises no `lsp` tool even after a Settings save configures `settings.lsp.vtsls`; a host that opened with one keeps the tool after a save clears the section, and each call then fails `LSP_UNAVAILABLE`. The seam's one backend follows the save.
- Original trigger: A dynamic tool-list seam, or a report that a configured first server is unreachable from the model.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Tool presence is fixed at host open. A host that opened with no language server advertises no `lsp` tool even after a Settings save configures `settings.lsp.vtsls`; a host that opened with one keeps the tool after a save clears the section, and each call then fails `LSP_UNAVAILABLE`. The seam's one backend follows the save.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A dynamic tool-list seam, or a report that a configured first server is unreachable from the model.

## Source

[Frozen roadmap row `R-LSP-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L226)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 83. R-LSP-2

- Section: 5. Residuals with their trigger
- Frozen source line: 227
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-2 — Every query settles per query: it waits for the initialize handshake plus any active $/progress…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Every query settles per query: it waits for the initialize handshake plus any active `$/progress` tokens within one 30 s budget measured from the query's start, so a later indexing batch is waited for and a quiet instance answers at once. A token that never ends refuses `diagnostics` with `LSP_NOT_SETTLED` until a restart, while navigation proceeds on a possibly partial project and only logs. A project that indexes without announcing a token reads settled and is answered, so an answer can still be thin, or spurious through unresolved modules; that quiet-partial residual is not closed.
- Original trigger: A server that indexes quietly yet answers thin, a report of a never-ending token, or the next diagnostics change.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Every query settles per query: it waits for the initialize handshake plus any active `$/progress` tokens within one 30 s budget measured from the query's start, so a later indexing batch is waited for and a quiet instance answers at once. A token that never ends refuses `diagnostics` with `LSP_NOT_SETTLED` until a restart, while navigation proceeds on a possibly partial project and only logs. A project that indexes without announcing a token reads settled and is answered, so an answer can still be thin, or spurious through unresolved modules; that quiet-partial residual is not closed.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A server that indexes quietly yet answers thin, a report of a never-ending token, or the next diagnostics change.

## Source

[Frozen roadmap row `R-LSP-2`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L227)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 84. R-LSP-3

- Section: 5. Residuals with their trigger
- Frozen source line: 228
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-3 — The operational log ring is process-local and bounded (200 entries/64 KiB of UTF-8); a host close or…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The operational log ring is process-local and bounded (200 entries/64 KiB of UTF-8); a host close or restart drops it, and no log line is durable.
- Original trigger: A retained-log product decision or a restart-time diagnosis need.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The operational log ring is process-local and bounded (200 entries/64 KiB of UTF-8); a host close or restart drops it, and no log line is durable.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A retained-log product decision or a restart-time diagnosis need.

## Source

[Frozen roadmap row `R-LSP-3`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L228)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 85. R-LSP-4

- Section: 5. Residuals with their trigger
- Frozen source line: 229
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-4 — lsp.warm accepts any directory the host can resolve, not only a registered workspace, and starts the…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `lsp.warm` accepts any directory the host can resolve, not only a registered workspace, and starts the one backend with that directory as `cwd`. The page offers the registered workspaces, but the wire does not clamp the value.
- Original trigger: A second client, or a report that a warm root outside the registry indexed something unexpected.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`lsp.warm` accepts any directory the host can resolve, not only a registered workspace, and starts the one backend with that directory as `cwd`. The page offers the registered workspaces, but the wire does not clamp the value.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A second client, or a report that a warm root outside the registry indexed something unexpected.

## Source

[Frozen roadmap row `R-LSP-4`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L229)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 86. R-LSP-5

- Section: 5. Residuals with their trigger
- Frozen source line: 230
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-5 — Status, warm, restart and log are not serialized with a Settings save. A save that replaces the live…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Status, warm, restart and log are not serialized with a Settings save. A save that replaces the live backend aborts an in-flight warm with `LSP_RESTARTED`/`LSP_DISPOSED`, which the wire reports as a host fault rather than page input.
- Original trigger: A report of a failed Warm that coincides with a save, or a second writer of `settings.lsp.vtsls`.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Status, warm, restart and log are not serialized with a Settings save. A save that replaces the live backend aborts an in-flight warm with `LSP_RESTARTED`/`LSP_DISPOSED`, which the wire reports as a host fault rather than page input.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A report of a failed Warm that coincides with a save, or a second writer of `settings.lsp.vtsls`.

## Source

[Frozen roadmap row `R-LSP-5`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L230)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 87. R-LSP-6

- Section: 5. Residuals with their trigger
- Frozen source line: 231
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-LSP-6 — The Language server page keeps one busy flag: a slow warm disables Restart, Refresh and Log until it…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The Language server page keeps one `busy` flag: a slow warm disables Restart, Refresh and Log until it settles, the log panel can outlive the server it names, and a Save with no change is a silent no-op.
- Original trigger: A report of a stuck page, or a slow-server console.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The Language server page keeps one `busy` flag: a slow warm disables Restart, Refresh and Log until it settles, the log panel can outlive the server it names, and a Save with no change is a silent no-op.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A report of a stuck page, or a slow-server console.

## Source

[Frozen roadmap row `R-LSP-6`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L231)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [LSP residuals (B12 landed)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L222)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 88. R-PERF-1-A

- Section: 5. Residuals with their trigger
- Frozen source line: 241
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-1-A — Optional host attempt instrumentation, report-only Node operations and valid maintenance-window…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Optional host attempt instrumentation, report-only Node operations and valid maintenance-window browser acceptance exist. B1 still owns recording the valid same-machine host/Node baseline and its narrower coverage; instrument acceptance alone is not that baseline decision. No append/transport pairing or end-to-end frame cost is established.
- Original trigger: B1 valid host and Node-operation results; only that commit closes this row with narrower coverage/remaining limits named.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Optional host attempt instrumentation, report-only Node operations and valid maintenance-window browser acceptance exist. B1 still owns recording the valid same-machine host/Node baseline and its narrower coverage; instrument acceptance alone is not that baseline decision. No append/transport pairing or end-to-end frame cost is established.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: B1 valid host and Node-operation results; only that commit closes this row with narrower coverage/remaining limits named.

## Source

[Frozen roadmap row `R-PERF-1-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L241)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Import closure is administrative and does not meet this row's completion rule. The limitation stays dormant until a B1 commit with valid same-machine host and Node-operation results names the narrower coverage and remaining limits; only that B1-results commit discharges it. The operator records that commit here and leaves the issue closed if discharged, or reopens it with an actionable label if coverage remains. Do not schedule it before then.
```

### 89. R-PERF-1-B

- Section: 5. Residuals with their trigger
- Frozen source line: 242
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-1-B — The context projection still walks the harness's active-context surface per frame (about 0.3 ms at…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The context projection still walks the harness's active-context surface per frame (about 0.3 ms at 6k) because `context()` hands a freshly allocated entries array each read; only the per-message normalizations and prices are memoized.
- Original trigger: A harness that reuses the active-context array, or a measured context walk that becomes the frame's largest cost.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The context projection still walks the harness's active-context surface per frame (about 0.3 ms at 6k) because `context()` hands a freshly allocated entries array each read; only the per-message normalizations and prices are memoized.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A harness that reuses the active-context array, or a measured context walk that becomes the frame's largest cost.

## Source

[Frozen roadmap row `R-PERF-1-B`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L242)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 90. R-PERF-2-A

- Section: 5. Residuals with their trigger
- Frozen source line: 243
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-A — The browser lane's DOM quiet does not attribute display-paint timing.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The browser lane's DOM quiet does not attribute display-paint timing.
- Original trigger: DOM timings do not explain a visible-lag report.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The browser lane's DOM quiet does not attribute display-paint timing.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: DOM timings do not explain a visible-lag report.

## Source

[Frozen roadmap row `R-PERF-2-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L243)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 91. R-PERF-2-B

- Section: 5. Residuals with their trigger
- Frozen source line: 244
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-B — One session/page does not establish multi-session interference or cold-open behavior across session…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: One session/page does not establish multi-session interference or cold-open behavior across session counts.
- Original trigger: A lag report with multiple active sessions.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

One session/page does not establish multi-session interference or cold-open behavior across session counts.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A lag report with multiple active sessions.

## Source

[Frozen roadmap row `R-PERF-2-B`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L244)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 92. R-PERF-2-C

- Section: 5. Residuals with their trigger
- Frozen source line: 245
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-C — JSON-view bytes and the raw Node-only 5 MiB tool input do not test encoded wire-cap capacity.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: JSON-view bytes and the raw Node-only 5 MiB tool input do not test encoded wire-cap capacity.
- Original trigger: A large-view failure or a wire-cap capacity claim.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

JSON-view bytes and the raw Node-only 5 MiB tool input do not test encoded wire-cap capacity.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A large-view failure or a wire-cap capacity claim.

## Source

[Frozen roadmap row `R-PERF-2-C`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L245)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 93. R-PERF-2-D

- Section: 5. Residuals with their trigger
- Frozen source line: 246
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-D — Burst/no-DOM receipt counts do not identify dropped wire frames.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Burst/no-DOM receipt counts do not identify dropped wire frames.
- Original trigger: A delivery-loss report or a Chord publication sequence.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Burst/no-DOM receipt counts do not identify dropped wire frames.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A delivery-loss report or a Chord publication sequence.

## Source

[Frozen roadmap row `R-PERF-2-D`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L246)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 94. R-PERF-2-E

- Section: 5. Residuals with their trigger
- Frozen source line: 247
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-E — Host attempts and browser receipts cannot be paired across clocks/populations.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Host attempts and browser receipts cannot be paired across clocks/populations.
- Original trigger: A usable Chord publication identity.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Host attempts and browser receipts cannot be paired across clocks/populations.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A usable Chord publication identity.

## Source

[Frozen roadmap row `R-PERF-2-E`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L247)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 95. R-PERF-2-F

- Section: 5. Residuals with their trigger
- Frozen source line: 248
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-PERF-2-F — Host attempt start does not measure append-to-attempt latency.
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Host attempt start does not measure append-to-attempt latency.
- Original trigger: A Pi commit-time hook.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Host attempt start does not measure append-to-attempt latency.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A Pi commit-time hook.

## Source

[Frozen roadmap row `R-PERF-2-F`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L248)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Presentation frame (PERF-1, D4)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L233)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 96. R-T1-A

- Section: 5. Residuals with their trigger
- Frozen source line: 254
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-T1-A — The backoff Pi executes has no jitter: its pinned retryDelayMs is deterministic exponential…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: The backoff Pi executes has no jitter: its pinned `retryDelayMs` is deterministic exponential (`baseDelayMs * 2^(attempt - 1)`, capped), and the host adds no second retry layer to randomize it.
- Original trigger: A Pi release that exposes a retry-delay jitter knob, or a provider rate-limit report traced to synchronized retries.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

The backoff Pi executes has no jitter: its pinned `retryDelayMs` is deterministic exponential (`baseDelayMs * 2^(attempt - 1)`, capped), and the host adds no second retry layer to randomize it.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A Pi release that exposes a retry-delay jitter knob, or a provider rate-limit report traced to synchronized retries.

## Source

[Frozen roadmap row `R-T1-A`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L254)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Transient retry (T1)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L250)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 97. R-CHORD-1

- Section: 5. Residuals with their trigger
- Frozen source line: 262
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-CHORD-1 — Chord v2 announces a fixed 256-call window in its hello and queues calls past it instead of refusing…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: Chord v2 announces a fixed 256-call window in its hello and queues calls past it instead of refusing them. The number is Chord's constant (`dist/remote/host-link.js`), not a repo rule; the gateway test pins that a burst is admitted, not the size of the window.
- Original trigger: A Chord bump (re-read the constant), or a reported call that waits at the window.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

Chord v2 announces a fixed 256-call window in its hello and queues calls past it instead of refusing them. The number is Chord's constant (`dist/remote/host-link.js`), not a repo rule; the gateway test pins that a burst is admitted, not the size of the window.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: A Chord bump (re-read the constant), or a reported call that waits at the window.

## Source

[Frozen roadmap row `R-CHORD-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L262)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Pi 1.5.2 migration (Chord v2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L256)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```

### 98. R-HERMES-SURVEY-1

- Section: 5. Residuals with their trigger
- Frozen source line: 263
- State label: `residual`
- Intended Gitea state: `closed`
- Exact proposed title: R-HERMES-SURVEY-1 — docs/reference/hermes/ still records its survey at the 1.5.0 tree, including its pin inventory and…
- Original status: `residual` (unscheduled; trigger in third column)
- Original source: (residual table: limitation and trigger in the pinned roadmap row)
- Original work/limitation: `docs/reference/hermes/` still records its survey at the 1.5.0 tree, including its pin inventory and package line references; the migration deliberately did not edit the foreign-product survey tier.
- Original trigger: The next Hermes survey refresh, or a claim from that tier about the current 1.5.2 tree.

Exact proposed issue body:

```md
## Work or limitation (roadmap wording)

`docs/reference/hermes/` still records its survey at the 1.5.0 tree, including its pin inventory and package line references; the migration deliberately did not edit the foreign-product survey tier.

## Original qualification / trigger

`residual` (unscheduled; trigger in third column)

Trigger: The next Hermes survey refresh, or a claim from that tier about the current 1.5.2 tree.

## Source

[Frozen roadmap row `R-HERMES-SURVEY-1`](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L263)
Original source: (residual table: limitation and trigger in the pinned roadmap row)
Roadmap subsection: [Pi 1.5.2 migration (Chord v2)](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md#L256)

## Next allowed action

Dormant limitation, not a fixed issue. Do not schedule. If the documented trigger occurs, report the evidence on this issue and ask the user; the user decides whether the limitation becomes actionable and records that decision here or in the owning design. Only then does the operator reopen this issue and replace the `residual` label with the appropriate actionable status.
```
