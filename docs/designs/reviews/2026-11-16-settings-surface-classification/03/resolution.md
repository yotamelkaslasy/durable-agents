# Resolution — directed cycle 03

Cycle 03 reviewed target SHA-256
`0d766ec0517cb4260b2a82475870a375236cd73b4f30fcf38d015baa3f60f4b4` (383 lines).
The parent is the review orchestrator and writes this disposition record for the design's author.
The review recommendation was return to author: zero blockers, four majors and seven nits after
calibration. All ten reviewers settled; none was interrupted, retried or recorded as `not run`.

## User decision

On 2026-11-16 the user approved the design with its four majors deferred to the backlog, then chose
`docs/roadmap.md` as the destination rather than introducing a second backlog file. Approval is an
explicit acceptance of these known gaps, not a claim that the majors or nits have been fixed. The
design is `approved`, not implemented. Its header points to this cycle and its Approval subsection
records the accepted deferral; the rest of the reviewed plan is unchanged.

## Dispositions

`deferred` means the finding remains open. M1–M4 have the four authoritative roadmap entries linked
below; their work is not duplicated as a second backlog here. N1–N7 remain non-blocking review notes
for the implementation response, not completed changes or separately adopted capabilities.

| Consolidated item | Disposition | Change or reason |
| --- | --- | --- |
| M1 — classification-to-actual-card coverage | deferred | Accepted at approval; tracked as `SETTINGS-SURFACE-1` in the [roadmap](../../../../roadmap.md#3-client-surface). |
| M2 — provider-independent acceptance test | deferred | Accepted at approval; tracked as `SETTINGS-SURFACE-2` in the [roadmap](../../../../roadmap.md#3-client-surface). |
| M3 — mounted URL verification | deferred | Accepted at approval; tracked as `SETTINGS-SURFACE-3` in the [roadmap](../../../../roadmap.md#3-client-surface). No route framework or changed existing URL is adopted. |
| M4 — meaning and wording of file-only text | deferred | Accepted at approval; tracked as `SETTINGS-SURFACE-4` in the [roadmap](../../../../roadmap.md#3-client-surface), with the description-versus-rationale choice still needing a decision. |
| N1 — type probe and guarantee wording | deferred | Non-blocking review note. The isolated compiler check verified TS2741, TS2353 and TS2322; the temporary probe was removed. The target's probe and type-versus-test wording were not rewritten at approval. |
| N2 — documentation and export consistency | deferred | Non-blocking review note. The provider wording, route README task-list omission, helper export wording and shared-page clarification remain as reviewed. The raw blocker severity was rejected, not the factual documentation correction. |
| N3 — actual path-retrieval journey | deferred | Non-blocking review note. Keep the approved provider-free/pathless page; the path-navigation wording is not claimed fixed and no path-only remote is approved. |
| N4 — title ownership | deferred | Non-blocking review note. Align the wording if the type-linked two-map shape is retained. Co-locating titles remains optional and is not adopted by this approval. |
| N5 — Advanced card order | deferred | Non-blocking review note. The tuple/card insertion contradiction remains for the implementation response; approval does not choose a new product order. |
| N6 — implementation detail and historical shorthand | deferred | Non-blocking review note. No editorial cleanup is claimed by this approval. |
| N7 — semantic classification limit | deferred | Non-blocking review note. Structural coverage does not prove that a page edits a section's fields; semantic review remains necessary. No generated control-coverage machinery is adopted. |
| R1 — missing risks assessment | rejected | The full reviewed target has Risks and Mitigations at lines 365–383. Absence from the restricted feature range is not a whole-document omission; N7 retains the specific missing limitation. |

## Evidence and retention

Evidence commit `652384b` preserves the proposed design, all eight cycle-03 artifacts and cycles 01
and 02. The approval commit retains only cycle 03's `intake.md`, `consolidated_review_report.md` and
this file, with the raw stage reports and earlier cycles available in git history. The consolidated
review's recommendation is preserved alongside this later user decision rather than rewritten as a
clean review result.

The four major follow-ups are the only roadmap additions. The later section-page-list decision
remains outside this slice. No implementation, additional review cycle, new dependency, theme token,
wire method or change to unrelated source work accompanies approval. A later cycle requires another
reader directive under the design rules.
