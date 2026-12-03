# Consolidated EGM review — complete settings coverage in the Settings UI (cycle 06)

Target: `/home/you/Projects/durable-agents/docs/designs/2026-11-18-settings-ui-complete-coverage.md`
Revision reviewed: 1004 lines, SHA-256 `74b34b08a65af052917bf4cfd9ea7e864412cdca73d244ac322c5955cb9b760a`
(working tree, HEAD `fa38ce6`).
Preset: consolidated. Stages: 5 (`egm-zoom-out`, `egm-inventive-catalyst`), 6 (`egm-comprehension`),
7 (`egm-design`, `egm-structural`, `egm-style`), 8 (`egm-zoom-out` with the stage reports), 9
(`egm-implementation-readiness`, `egm-codebase-details`, `egm-style`). Ten settled reports; one time-check on
`egm-design`, which then settled. Roster and wait outcomes are in `intake.md`.

---

## Verdict

**No blocking defect.** Seven findings arrived labelled Blocker across the five stages; four fail a check
against the tree, and the other three are one-line plan or copy gaps, not design defects. The design's
decisions — the field→page record, the five-page rendered gate, the four purpose cards, deleting Advanced, the
no-host-change boundary, the sandbox consent and fence — are unchanged and were not reopened by any stage.

Severity after adjudication: **0 blockers, 10 majors, 14 nits.** Every major is a sentence, except two
contradictions that should be settled before an implementer reads the record. The cycle-05 fixes are in and
verified (the fence copy now names all three causes; step 2 and the Technical Plan agree on the provider list;
`inlineMaxTokens` states the independent limit; the bad-root recovery is on the page note).

Recommendation: **approve now**, recording the two contradictions as one-sentence corrections in the
resolution (or apply them first and approve the corrected text). Approval is the user's act; the report does
not change `Status`, which stays `proposed` with no `Reviewed:` field.

---

## Blocker claims and why they do not survive

| Claim | Source | Check | Verdict |
| --- | --- | --- | --- |
| "Drop `EXPECTED_*`, `assertRenderedFields` and `data-settings-field`; keep only the type gate" | Z6-1 | Cycle-03 recorded decision (items 5 and 6); the design states the trade-off | Rejected — recorded scope. |
| "Card ids, page ids and route folders are never tied together" | C6r-1 | The Technical Plan states each route's three files; Files names every page module | Major (the row-order sub-point), not Blocker. |
| "The roots editor cannot be used on a host that refuses to open" | D6-1 | The page note states the limitation and the recovery; what is missing is the same sentence in The Problem and R5 | Major (disclosure), not Blocker. |
| "The Decision record says `sessionReferences` stays literal while the bounds section reads its schema" | Style6-1 | Lines 62–63 versus 706 | **Real.** Major — the bounds section governs; the clause is stale. |
| "The untouched-field fallback has no mechanism" | IR6-1 | The draft starts from the saved value, so the fallback is a no-op | Nit. |
| "`doctor` never validates `settings.json`, so the live precondition is vacuous" | CD6-4 | `doctor-cli.ts:11` imports `checkSettingsDocument`; `:123–130` runs "the same parse and validation the host uses" | **Rejected — false.** |
| "Step 1's typechecks cannot fail on a comment edit" | Style9-1 | A broken JSDoc block is a parse error, so the typecheck is a weak but real gate | Minor. |

---

## 🟡 Majors

### C6-01 — The Decision record contradicts "Bounds on the page" on `sessionReferences`
Lines 62–63 say "keep literals only for `toolResults` and `sessionReferences`"; line 706 says the
`sessionReferences` rows read `SessionReferenceSettingsSchema` rather than adding a literal group. The later,
more specific rule governs; the Decision record needs its one clause corrected.
**Fix:** in the bullet, "keep a literal set only for `toolResults` and the job-wait minimum; the
`sessionReferences` rows read the schema's own bounds".

### C6-02 — The Sandbox page's row order contradicts its own safety rationale
R4 says "the mode row is last on its page" and step 6 says "mode select last", but the four-page table, the
copy section and `EXPECTED_SANDBOX` all put `defaultMode` first. The rendered gate compares sets, so no test
would catch it.
**Fix:** put the roots row first everywhere (table, copy, list) or drop "last" from R4 and step 6. One order.

### C6-03 — `SETTINGS_SURFACE_4` is still described three ways
Lines 44–48 (stays `needs decision`; the user retires or rewrites it), line 80 ("states the end state"),
line 166 ("its subject is deleted by this design"). Third cycle for this item.
**Fix:** one Decision-record sentence: the row stays `needs decision` until the user retires it; this design
deletes its subject; the catch-all page is a new row.

### C6-04 — The rendered gate's follow-up has no owner
The five untouched pages, including the LSP page's five `<details>` leaves, are type-gated only; the design
says "a follow-up can adopt them" and names no row. Every stage asked for the owner.
**Fix:** name the follow-up row, or say the design leaves it to the roadmap owner with a trigger.

### C6-05 — Step 6 leaves three decisions open
Which order defines "strictly wider" (`SANDBOX_MODES`' index), whether roots compare as sets (ignoring
order), and which module owns the dialog state (the page module). One sentence each.

### C6-06 — Step 7 does not say Context's six rows become `SettingsOverrideRow`
With `field`, `overridden` comparing the draft to `hostSettingsDefaults(...)`, `onReset` as a draft write, and
a new reset assertion. Real semantic change to an existing page.

### C6-07 — Step 1's inventory is imprecise
Fifteen listed versus "sixteen" in the step and "eleven" in The Problem; four separate "edited in
`settings.json`" sentences (`settings.ts:168`, `:194`, `references.ts:82`, `sandbox.ts:40`) are inside the
counted sites but not distinguished; the two test-file comments drop different halves.
**Fix:** the search-string form, one count, and per-file kept/dropped clauses.

### C6-08 — `route.test.tsx` has three affected literals, not two
The provider-free entry, the provider-wrapped list, and the test name/assertion at line 49.

### C6-09 — `ConfirmationDialog` has no path in the Files map
`apps/web/app/components/confirmation-dialog.tsx` is read by the Sandbox page test and the allowlist needs it.

### C6-10 — Several risk mitigations have no acceptance condition
Seven of twelve end with work and no check (R2's copy review, R4's fence, R6's literals). Mark them
"accepted" or name the check.

---

## 🟢 Nits

Untouched-field fallback clause (delete it); "two refusals" versus three on the basename list; the hub title
`RegExp` should be escaped; the manual duplicate inputs should be named; `assertRenderedFields`'s `pageId`
type; whether `tsc` covers `*.test.tsx`; step 8's `pnpm`/`vp` form; the `head + tail` manual step now tests a
page refusal; the contracts-suite caveat; the docs-script duplication; step 8's stale-sitemap expectation;
`pageFieldPaths` O(leaves); step 1's gate wording; the `host-settings.ts:653` comment's replacement sentence.

---

## What holds (do not reopen)

- The diagnosis and the field record: a section-level `satisfies` cannot see a new field; a field→page record
  over `keyof HostSettings`, with `lsp.vtsls` expanded, is the minimal fix. Reviewed six times, never refuted.
- The rendered attribute and the five literal lists as a review witness.
- The recorded product shape: four purpose cards, `progress` on Context, Advanced deleted, no search, no
  editable catch-all.
- No host capability change; the contract edits are public JSDoc prose only.
- The cycle-05 four fixes: the fence copy names the usual cause and the two it cannot distinguish (and the
  dialog labels are pinned); step 2 and the Technical Plan agree that the route `index.tsx` wraps the
  provider; `inlineMaxTokens` states the independent limit; the bad-root recovery is on the page note.
- The arithmetic: 16 sections, 38 immediate fields, 48 leaves, 11 cards, 5/10/3/2/8 paths — verified.

---

## Cycle state and next step

- `06/` holds `intake.md`, the five stage reports and this report. No `resolution.md`.
- The target stays `proposed`, uncommitted, at `74b34b0…`; this cycle edited nothing.
- **Recommended:** approve. Record C6-01 and C6-02 as pre-implementation corrections and C6-03…C6-10 as
  accepted residuals in `06/resolution.md`. The approval commit sets `Status: approved`, adds `Reviewed:`,
  regenerates `SITEMAP.md`, and keeps only this cycle's `intake.md`, `consolidated_review_report.md` and
  `resolution.md`.
- **Alternative:** apply the two contradictions and the eight one-line majors, then run a seventh cycle. The
  report already finds no blocker; that is a cost choice.
