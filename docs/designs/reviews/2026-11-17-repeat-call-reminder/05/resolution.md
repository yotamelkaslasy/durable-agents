# Resolution — cycle 05

Parent's disposition record for `consolidated_review_report.md` (cycle 05). The target is unchanged at
the reviewed revision (579 lines, SHA-256 `718dd48…08a417`); editing it would have invalidated this
cycle's evidence. All four user decisions are recorded in the design's Non-Goals, D2, D3 and Contracts;
the remaining rows are plan, test and prose precision, and the design's verdict is approvable.

| Item | Disposition | Change or reason |
| --- | --- | --- |
| CR5-1 | deferred (before implementation) | Author: give step 13 an executable reader-submit path, or drop case 3 and say the reset trigger is step 7's `submitText` unit. |
| CR5-2 | deferred | Author: name the step 4 surface options, the `Decisions()` broker, the preset, the throwing-hook case and each assertion's oracle. |
| CR5-3 | deferred | Author: give the `exactOptionalPropertyTypes` conditional and name the two keyed `admitNotice` callers. |
| CR5-4 | deferred | Author: replace the order sentences in `docs/architecture.md:67` and `index.ts:113-121`, and add the copy-ownership sentence. |
| CR5-5 | deferred | Author: D3 and Risks say no bound exists today; HERM-2 would, and it is undecided. |
| CR5-6 | deferred | Author: pin step 7's receiver and the card click query. |
| CR5-7 | deferred | Author: state that the wrap sees schema-validated arguments (defaults materialised), or define identity over the raw call. |
| CR5-8 | deferred | Author: name the refused `edit`/`steer` replacement and the `ensureSessionContext` throw edges in D2, or move the reset to the first statement. |
| CR5-9 | deferred | Author: assert two firings call `submit` twice, and assert `data.source` against the label pair. |
| CR5-10 | deferred | Author: name the same-step fan-out edge and add a CUJ or risk bullet; no round id exists. |
| CR5-11 | deferred | Author: step 16 rewrites LOOP-2's "same as LOOP-1" source. |
| CR5-12 | deferred | Author: one calibration pass — Overview pointer instead of a D1–D3 gloss, one sweep/DSH account, risk → trigger → action, name the compaction guard, state the Pi dedupe. |
| N1–N10 | deferred | Author: apply the ten plan nits (step 15 anchors, astral count, export block, coverage literals, request-id surface, fourth-result oracle, `/` line 78, options defaults, no-rethrow, layout fixture). |
| Rejected: reject the feature / re-decide it | rejected | It removes D1's reader row and the user-confirmed scored copy, and re-opens the detector shape kept in this revision. |
| Rejected: log-derived chain / lazy seed | rejected | It moves the detector to a durable read on the tool path; the user kept the process-local chain and the restart limit is named with a trigger. |
| Rejected: changed-result signal | rejected | It changes the detection shape and adds an output-shape coupling; the poll cost is accepted with the verbatim copy. |
| Rejected: per-tool window / per-script chain | rejected | The mixed-progress miss is a Non-Goal by the user's decision; the Code Mode question is roadmap work. |
| Rejected: chain in `host-session` | rejected | The wrap and detector are tool-surface concerns; the structural port is the `FileObservationHooks` shape. |
| Rejected: delete the layout cases | rejected | They pin the routing against a future presenter arm; the form-independent case is cheap. |
| Deferred: delete the 256-session bound | deferred (author) | Either delete it (the file-observation map has no bound) or own it as a memory policy with an eviction trigger. |
| Deferred: `api.getTask` nesting check | deferred (author) | It adds a seam and an async read; the `/` predicate is the current choice with its risk. |
| Rejected: delete the index pins | rejected | The placement is load-bearing; the three existing tests must move regardless. |

## Verdict

The design is approvable: the channel, the placement, the reset rule, D1's row, the verbatim copy, the
single-slot detector and the constructor test seam are settled, and the four user decisions are recorded
in the record. The plan is not executable in two places (CR5-1, CR5-2); the other rows are precision.
Apply CR5-1 through CR5-12 and the nits in the implementation commit, or direct a short cycle 06 if the
user wants them reviewed before approval.

## Cycle close

- Review-evidence commit: the full folder (intake, five stage reports, consolidated report, resolution)
  records the cycle. The target is byte-identical to the intake revision (579 lines,
  `718dd48…08a417`), and the cycle wrote nothing outside its folder.
- Approved on 2026-11-17 with CR5-1 through CR5-12 and the nits as implementation conditions; they
  change the plan, tests and prose, not the behaviour. The approval commit keeps this cycle's retained
  set and removes the raw stage reports and the earlier cycles.
- `Reviewed:` cites this cycle.
