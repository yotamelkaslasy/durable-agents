# Consolidated review — Settings surface classification, cycle 03

## Result

**Return to author: 0 blockers, 4 majors and 7 nits after deduplication and severity calibration.**
One additional consolidated claim is rejected as a range artifact, not a defect in the whole document.
The design remains `proposed`; this report neither approves it nor authorizes implementation.

The architecture does not need replacement. Preserve the exhaustive web-owned classification, the
reader's provider-free Advanced page, the dependency-free ID module and the absence of new host reads,
wire methods, dependencies or theme tokens. The important revisions are to the promised checks and
the page's substantive copy, not to product scope.

Ten definition reviewers settled across five sequential stages. There were no reviewer retries,
interruptions, time-checks, inaccessible required reads or reviewers recorded as `not run`. The
inventive reviewer returned no findings. All complete reviewer outputs are in the stage reports;
comprehension retains both paraphrases. Required-read completion is self-reported, not independently
verified tool evidence. See `intake.md` for child IDs, target hash and final verification results.

## Scope and method

- Target: `docs/designs/2026-11-16-settings-surface-classification.md`, 383 lines,
  SHA-256 `0d766ec0517cb4260b2a82475870a375236cd73b4f30fcf38d015baa3f60f4b4`.
- FeatureRange: 1–290; DetailedRange: 291–383. The target was not edited during review.
- Preset: consolidated, no resolver or remediation loop. No additional GoldfishContext and no
  Markdown links to add. Reviewers could check the source paths the target names, except the
  comprehension reviewer, which received the target alone. Stage 8 received Stage 5–7 reports.
- Raw findings: 41 numbered items: Stage 5 four, Stage 6 four, Stage 7 fourteen, Stage 8 five and
  Stage 9 fourteen. Compound findings remain compound in this count; the matrix below maps every one.
- Prior review reports were not reviewer input. This is a fresh review of the current target, not a
  vote to repeat the previous cycle's dispositions.

## Majors

### M1 — Close classification-to-actual-card coverage

**Target:** G2, CUJ 1, lines 133–134, 195–205 and 224–244; Phase 1 and risk mitigations.

The promised checks still permit the omission the design means to prevent. Add a new tuple ID, a
`page` classification and a mounted route, but omit the corresponding `SETTINGS_SECTIONS` card:
all listed assertions can pass. A `readonly SettingsSection[]` restricts allowed element IDs; it
is not an exhaustive record. The hand-pinned hub fixture protects known cards, not a newly omitted one.

**Required correction:** Compare the distinct classified page IDs with the actual host-backed card
IDs in both directions, excluding `appearance` and `advanced`. Compare all card IDs with the tuple
and check uniqueness. Preserve many sections mapping to one page, especially Context. The existing
metadata and tests suffice; keep the dependency-free ID authority and do not add a registry framework.

**Acceptance:** A classification referencing a permitted and mounted ID with no actual card fails.
An unclassified host-backed card, a tuple-only ID and duplicate card IDs also fail.

### M2 — Test Advanced without supplying the excluded dependency

**Target:** G3, CUJ 2, lines 237–244, Phase 1 and manual verification.

`renderSettingsPage` always constructs a complete host view and supplies a ready settings context.
An accidental `useSettings()` or `useSettingsView()` call in Advanced would therefore pass its only
specified render test. A route-source assertion about the provider wrapper does not catch that call.

**Required correction:** Render Advanced using Testing Library with `MemoryRouter`, without a
settings context. Assert the header, the complete ordered list, and absence of path/copy action,
form, Save and settings Retry UI. Reuse the existing Appearance test pattern; no shared helper
change or new dependency is needed.

For the host-failure acceptance check, distinguish refusal of the settings read from failure of the
whole connection. State the visible result and observe separately that Advanced initiates no
settings read. A mock or refusal-injection technique is implementation discretion, not a new host
capability. Do not add a production failure-injection API.

**Acceptance:** Introducing a settings-hook dependency makes the provider-free test fail. A refused
settings read does not replace Advanced's heading and list with a settings loading/Retry state, and
visiting Advanced starts no settings-read call.

### M3 — Verify the mounted URL, not only the route module filename

**Target:** G2, lines 240–244, Phase 1 route-test edits and the route-drift mitigation.

The existing test only searches `routes.ts` for quoted filenames. A declaration such as
`route("different-url", "./routes/dashboard/settings/advanced/index.tsx")` still passes the proposed
filename check while the Advanced card's destination is unmounted. Deriving filenames from IDs
alone does not fix that weakness.

**Required correction:** Check the settings child path/module pairing for each ID and its agreement
with the actual card destination. A narrow assertion or route-config check in the existing suite is
enough. No production route registry, generalized Router interpreter or changed existing URL is
required. If URL equality is deliberately excluded, narrow G2 and the route-drift mitigation instead
of claiming the current filename assertion verifies it.

**Acceptance:** Renaming the mounted path without changing the module filename fails; a mismatched
card destination also fails if the stated destination guarantee is retained.

### M4 — Define what the file-only text means and make it readable

**Target:** G1–G3, classification literals at lines 159–166 and Advanced rendering specification.

The field is called `reason`, but its values describe a section's subject rather than explain why
it has no form. The page's only substantive content includes unexplained phrases such as "standing
file-effect mode", "tool-result boundary" and "commit cadence". A reader learning which file-only
settings exist cannot reliably use that copy.

**Required correction:** Decide whether the field describes what the section controls or gives the
reason for file-only status. Use one meaning consistently in the union, requirements, UI and tests;
use plain language that does not require knowing host internals. Subject descriptions are sufficient
for the stated discovery journey; the review does not require inventing eight new product rationales.
Drop the mechanical requirement that every entry start with "The".

**Acceptance:** Each title and accompanying text tells a reader what the section controls, or clearly
states its file-only rationale if that is the chosen meaning, without unexplained internal vocabulary.

## Nits

### N1 — Correct the type probe and distinguish type checks from relationship tests

Removing a record row produces another missing-key diagnostic, not a surplus-key diagnostic. Restore
the first probe, add an unknown classification property for the surplus case, then restore it before
completion checks. `route: SettingsPageId` already type-checks permitted ID membership; tests are
needed for actual card coverage and mounting. Align CUJ 1, the record explanation and the architecture
replacement sentence with that distinction.

The parent's isolated CLI probe confirmed missing key `TS2741`, surplus key `TS2353` and invalid page
ID `TS2322` with installed TypeScript 7.0.2. These were three expected negative diagnostics, not three
failing repository tests. The temporary probe stayed inside cycle 03 and was removed. Neither the
contract nor the target was modified for it.

### N2 — Make the documentation and export instructions internally consistent

- Advanced is not the sole provider-free section page: Appearance is provider-free too; the hub also
  reads no settings. Qualify broad README statements about settings providers and saving accordingly.
- Explicitly replace the old "a new setting is a card plus route" invariant in
  `apps/web/app/routes/dashboard/settings/README.md:17` with the architecture link, matching the
  already stated documentation-ownership rule. Phase 2 currently lists only other edits there.
- Replace "add the public types" with the already chosen private helper types; do not create unused
  exports or reopen the decision about the record's public consumers.
- Say that a section may reference an existing or newly added card and mounted page. Do not imply a
  new card is required for each new contract section; Context is intentionally shared.

The raw codebase reviewer rated the provider wording a blocker. It is a real contradiction but a
localized documentation correction, not an architectural blocker; it is calibrated here as a nit.
The missing route-README instruction is also narrowed: the architecture section already requires it,
so this is a task-list omission, not an absent ownership decision.

### N3 — State the actual path-retrieval sequence

Replace "one Back-link away" with: return to the hub, select a host-backed page, and wait for its
settings read to succeed. The hub itself has no path. A failed host read still prevents path retrieval
although it does not prevent viewing Advanced. On-page directions are a possible copy improvement,
not grounds to reverse the provider-free/pathless decision or add a path-only remote.

### N4 — Match title-ownership wording to the chosen shape

G1 says a file-only row names its title, but titles are in the separate, type-linked `SECTION_TITLES`
map. State that each key requires both entries if that shape is retained. Putting the title directly
in the file-only variant is an optional simplification, not a required architectural change; neither
shape is inherently unsafe or untyped.

### N5 — Reconcile Advanced card ordering

The tuple places Advanced after Appearance, but Phase 1 says to insert its card after Language
servers, before Appearance. The tuple comment also claims hub ordering. Align the tuple, card list,
insertion instruction and pinned fixture, or explicitly state that the tuple does not own visual
order. No ordering choice was made by this review.

### N6 — Remove detail and historical shorthand that obscures the decision

Keep metadata ownership, shape, data flow, failure cases and acceptance criteria. Move or trim
mapped-type mechanics and diagnostic-code commentary where they dominate the high-level discussion;
CSS class names and selector-prefix mechanics need not be approval criteria. Remove arbitrary copy
grammar, unsupported "half the work" and safety/effort comparisons, and unexplained "owner read",
"persistent comparison", brainstorm rankings or prior-discussion references. Preserve concrete scope
exclusions without requiring a reader to reconstruct the conversation.

### N7 — State that exhaustive classification is not semantic UI coverage

A section can be classified to a real card whose page edits none of that section's fields. Structural
checks cannot prove the mapping's meaning. Add that limitation and require semantic review of page
mappings, without adding field/control registries or generated semantic-coverage machinery. A short
statement that this static page adds no host-write authority and renders a small linear list would
also make the bounded risk clear; no new non-functional programme is warranted.

## Rejected claim

### R1 — The document has no risks assessment

The feature reviewers were intentionally scoped to lines 1–290. The full target has `## Risks and
Mitigations` at lines 365–383, after the implementation and verification sections as the repository's
design rules require. Absence from the assigned range is not absence from the document. Do not move
or duplicate the whole section merely to satisfy the split. N7 retains the specific missing semantic
coverage limit, which remains valid after reading the full document. Stage 8 independently made this
distinction.

## Traceability matrix

Raw IDs identify numbered findings in the stage reports; comprehension items are C-1 through C-4,
and intermediate zoom-out items are IZ-1 through IZ-5 in their original order. No raw finding is
silently discarded. A row mapping to several items contains distinct claims addressed separately.

| Raw finding | Consolidated item(s) | Parent disposition of claim |
| --- | --- | --- |
| ZO-1 | M1, M3 | upheld |
| ZO-2 | M2 | upheld |
| ZO-3 | N6 | upheld as editorial |
| ZO-4 | N4 | optional shape change; wording correction upheld |
| C-1 | M4 | upheld |
| C-2 | N1 | upheld; calibrated to nit |
| C-3 | N1 | upheld |
| C-4 | N2 | upheld |
| D-1 | M1 | upheld |
| D-2 | R1, N7 | absence claim rejected; specific limitation retained |
| D-3 | N3 | factual correction upheld; UI guidance optional |
| ST-1 | R1, N7 | absence claim rejected; specific limitation retained |
| ST-2 | N4 | wording correction upheld |
| ST-3 | N1 | upheld |
| SY-1 | M4 | upheld |
| SY-2 | N3 | upheld; calibrated to nit |
| SY-3 | N1 | upheld; calibrated to nit |
| SY-4 | N2 | clarification upheld; many-to-one already stated |
| SY-5 | N4 | upheld |
| SY-6 | N6 | upheld as editorial |
| SY-7 | M4, N6 | upheld |
| SY-8 | N6 | upheld as editorial |
| IZ-1 | M1, M3 | upheld |
| IZ-2 | M2 | upheld |
| IZ-3 | N4 | optional shape change; wording correction upheld |
| IZ-4 | N7, R1, N2 | specific limit upheld; missing-section claim rejected |
| IZ-5 | N1, N2, N3, N6, M4 | small corrections retained at their calibrated levels |
| IR-1 | M2 | upheld |
| IR-2 | N1 | upheld |
| IR-3 | N5 | upheld |
| CB-1 | M1 | upheld |
| CB-2 | M2 | upheld |
| CB-3 | M3 | upheld |
| CB-4 | N2 | factual correction upheld; blocker severity rejected |
| CB-5 | N2 | task-list omission upheld; calibrated to nit |
| CB-6 | N1 | upheld |
| IS-1 | N1 | upheld; calibrated to nit |
| IS-2 | M2 | visible outcome/no-read check retained; technique is implementation discretion |
| IS-3 | N3 | upheld; calibrated to nit |
| IS-4 | N2 | upheld |
| IS-5 | N2 | upheld |

## Next state

`resolution.md` records a disposition for every consolidated item. No target changes were made, so
accepted defects are deferred to the author's response, not marked fixed. The review did not add or
remove roadmap rows: these are findings on the existing proposal, not newly adopted capabilities.
The later page-list decision stays outside this slice. No review-evidence commit, approval commit,
status transition, implementation or additional review cycle was performed or authorized.

## User approval after review

The review recommendation above remains the review result, not a claim that its findings were fixed.
On 2026-11-16 the user approved the design with M1–M4 deferred to `SETTINGS-SURFACE-1` through
`SETTINGS-SURFACE-4` in [the sole backlog](../../../../roadmap.md#3-client-surface). The user chose that
existing roadmap rather than a second backlog file. See `resolution.md` for the approval disposition.
The complete raw reports and earlier cycles are preserved in evidence commit `652384b`; approval
retains only this cycle's intake, consolidated report and resolution. No implementation was done.
