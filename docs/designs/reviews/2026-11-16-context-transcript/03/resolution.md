# Resolution — context transcript, cycle 03

The parent is the review orchestrator, not the author. At the reader's direction this resolution
applies the accepted decisions to the design; the cycle's evidence still covers the reviewed
revision, so the gate does not carry to the revised blob.

- Reviewed revision: 809 lines, SHA-256
  `1daea764cf6a71a4abc6b62c93ac3cb850b588469487a979deeda7ddee87f6cc`, `Status: proposed`.
- Revised revision: 860 lines, SHA-256
  `51cda0662ddf3c3f661765b65316c7fb282e2bbf80826065341c5bd1b53eda68`, `Status: proposed`.
- The target changed three times before the reader froze it; the cycle paused and re-ran every stage
  on the frozen revision. This resolution is the reader's answer to the consolidated blockers and
  majors, applied after the cycle closed.

## The reader's decisions

The reader accepted the recommended package: one source vocabulary for every record, a neutral
absent-reason heading, and the mechanical fixes. The six product calls:

- **Old records adopt the source vocabulary.** A sourced record uses its source's heading even when
  it predates the change; a record with no recorded source keeps today's copy and body.
- **A settlement with no recorded reason reads `Subagent run ended`** (neutral), not
  `Subagent run ended unexpectedly`.
- **The `references`/`skills` copy repair ships here** with a Goal and a context-row test.
- **Schedule keeps the generic `Host notice` heading and no account line**; `taskId` and
  `occurrenceAt` stay in the Source pane.
- **Record `senderLabel` only for a real name**; the row renders `from session <id>` when absent.
- **The account is bounded to 160 code points**; the full value stays in the Source raw JSON.

## Dispositions

| Item | Disposition | Change |
| --- | --- | --- |
| B1 — the proof cannot be built or pass | resolved | G7 and the Verification Plan are rewritten as seam tests: writer tests prove the real drafts; `present.test.ts` proves the projection; `copy.test.ts` proves the wire; `trajectory-record.test.ts` and the row tests consume the copied fixture. The oracle is "facts from the commit, display words from the pinned list"; the single illegal end-to-end import chain is gone. |
| B2 — the fallback rule | resolved | G3, G6, CUJ 4 and the Risks now state one rule: a sourced record uses its source vocabulary, a record with no recorded source keeps today's row, and a missing optional fact changes only its slot. The neutral absent heading replaces the unexpected-ending claim; schedule uses `Host notice` with no account line; Alternative N records the rejected old-title option. |
| B3 — no owner for the source vocabulary | resolved | The Chat section defines one vocabulary in `trajectory-record.ts` (heading, label, account, pinned display words); G2 drops the separate label slot; the inspector and the tests read the same table; the job example no longer repeats `Background job`. |
| B4 — the `references`/`skills` repair changes old rows | resolved | New Goal G8, item 20 adds the recall/catalog case, and the Verification Plan names it. |
| B5 — the dispatcher `detail` duplicates the body | resolved | The Chat section and item 14 say notice sources return `preview` and no `detail`; `contextDetails` keeps the model text as the body. |
| M1 — no owner for the notice facts | resolved | Item 1 makes `notices.ts` the payload owner with a `satisfies` pin to `SourcedContextFacts`; item 2 imports the schedule shape from `ScheduleDeliveryEntryData`; the Technical Plan's schedule arm uses `Pick<ScheduleDeliveryEntryData, …>`. |
| M2 — `exitCode`/terminal status | resolved | The union uses the terminal status union; the builder treats `exitCode: null` as "no code"; item 9 adds the fixture. |
| M3 — the five→six heading map | resolved | The Technical Plan writes the map; "unrecognized" is dropped because the schema rejects it; the absent reason uses the neutral heading. |
| M4 — the account bound | resolved | 160 code points in the vocabulary; the row text and `title` are bounded; the full value stays in the Source JSON; item 9 adds the long-label case. |
| M5 — `senderLabel` semantics | resolved | Items 6 and 7 record only a real name (the relay never records the id as a label) and test the unnamed case; the account renders `from session <id>` for the fallback. |
| M6 — no phasing | resolved | The Detailed Plan gains a five-slice table; items 14, 16 and 23 land in one commit. |
| M7 — item 10's copy contract | resolved | Nested `copySourceFacts`, the file's local `assertNever`, `references` with `stats`, a maximal fixture and a copied-key pin. |
| M8 — item 24's pane contract | resolved | 160-code-point rows, the inspector's `stringWrapping`, and `PayloadBlock` inside a `ChatAccordion` disclosure. |
| M9 — items 28–35 target absent text | resolved | The items now name the real README sections and architecture rows (`Job completion notice`, `Client transcript row`, `Session event`, `View field`); the contracts README owns "notice = sourced context"; no invented `host-session-view` row. |
| M10 — the Chat row rewrite | resolved | Item 16 names the trigger slots, keeps the `data-chat-notice*` hooks, removes the explanation sentence; item 21 uses the trigger text as the accessible name; item 22 is a row-rendering update. |
| N1–N18 | resolved | The typo (`SUBAGENT_STOP_REASONS`), `jobKind`, the bounded-arrays phrase, the copied-omission wording, item 23's no-gate statement, item 12's job-only scope, the anchor fixes, the risk title, item 19's sheet owner, the per-package commands, the five-plus-neutral heading wording, the trimmed Open Questions, the removed `Finalization`/G8/`gap` sections, the DSH/brief links, the schedule shape, the new old-record fixture and the proof-rule owner are applied. |
| R1 — goal rounds are CONTEXT today | rejected | The presenter attaches no context to a goal round (`present.ts:2499-2505`, `:2514-2517`); the record falls back to `trajectoryCellKind("user")`. |
| R2 — the scheduler needs `HostNoticeData` | rejected | The scheduler submits its own `ScheduleDeliveryEntryData`; it never uses `SubagentNoticeDraft`. |
| R3 — skill invocations gain the named pane | rejected | They already carry a context; the named pane renders only when `sourceFacts` exists. |
| R4 — the busy path may not preserve `data` | rejected | `admitNotice` spreads `draft.data` and adds `form` (`conversation-context.ts:346`). |
| R5 — an orphan H3 in "What the reader sees" | rejected | Line 57 is a bold bullet, not a heading. |
| R6 — the committed data never carries `form` | rejected | Both delivery paths add `form` to the committed entry data. |
| R7 — G7 is undefined | rejected | G7 is defined in Goals. |
| R8 — the move and the copy-helper relation are unstated | rejected | The move is stated in the Technical Plan; the helper relation is now one sentence in item 10. |
| R9 — the silent-drop defect is unexplained | rejected | The Problem states the omission with the file. |
| R10 — the summary-wording risk title | rejected | The body says the account/body change and the heading does not; the title names that. |
| R11 — the Stage 8 preamble | rejected | The frozen file did not carry those texts; the findings themselves were kept. |
| R12 — the readiness test-file findings | rejected | It self-reports not reading those files; the codebase reviewer's reads replace them. |

## Acceptance

- At 2026-11-16T21:27:17+02:00 the reader accepted the revised revision above as the gate. The
  approval is recorded by `Status: approved` and `Reviewed:
  docs/designs/reviews/2026-11-16-context-transcript/03`; no fourth cycle runs.
- The stage reports and consolidated report cover the **809-line, `1daea764…`** reviewed revision;
  the accepted gate blob is the 860-line revised revision. This record holds both hashes, and the
  accepted revision carries the reader's decisions.

## Gate note

- The design passes `pnpm run verify-designs` (8 designs, sitemap current); `pnpm run verify-md-links`
  and `pnpm run verify-docs-index` pass.
- The review-evidence commit `763ebdd` contains the full folder; the approval commit keeps the
  retained set (`intake.md`, `consolidated_review_report.md`, `resolution.md`) and removes the five
  stage reports from the tree, with them kept in `763ebdd`'s history. The working tree already
  carries the retained set and the approved header.
- The approval commit itself is pending: the generated `docs/designs/SITEMAP.md` also lists two other
  in-flight designs (`2026-11-16-child-tool-removal.md`, `2026-11-16-settings-surface-classification.md`),
  so committing it now would either link to untracked files or pull another session's designs into
  this approval. The sitemap and the approval diff are ready; the commit waits for those designs to
  settle (or for a filtered sitemap). `verify-designs` is green in the working tree.
- No implementation was performed. The status is `approved`, not `implemented`.

## What is still the reader's decision

- Implementation starts now that the design is approved; the reader directs it.
- Whether a schedule-specific title ever replaces the generic `Host notice` (currently out of scope).
- The tier question three reviewers raised: the required Detailed Implementation Plan forces 35 file
  items on a small contract change, and the phasing requirement then fails. That is a separate design
  about the tier, not this document.
