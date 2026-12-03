# Consolidated item disposition

The user authorized non-blocking Gitea follow-ups and bounded scope on 2026-11-21. Every consolidated item is recorded below without downgrading its severity. The user explicitly selected “Approve with these explicit prerequisites” on 2026-11-21 after disclosure of the newly discovered correctness/readiness deferrals. No production implementation has begun. There are no Blockers, but deferred Majors remain real work.

| Item | Severity | Disposition | Change or reason |
| --- | --- | --- | --- |
| C01 | Major | deferred | Issue 190; urgent implementation prerequisite: retain frozen id on ambiguous storage/runtime failure; both-or-neither atomicity does not establish known outcome. Add store-then-error/reopen acceptance tests. The target's failed-commit wording is not corrected in this cycle. |
| C02 | Major | deferred | Issue 188; accepted lifetime-history performance risk. Measure before cap/ledger decisions; no redesign in this feature. |
| C03 | Major | deferred | Issue 189; accepted mandatory-persistence availability/privacy trade-off. No unsafe fallback. |
| C04 | Nit | deferred | Issue 189; preserve reuse now, consider neutral helper ownership later. |
| C05 | Nit | deferred | Issue 192; specify result-to-feed waiting and resubscription/recovery without a second catalog or polling. |
| C06 | Nit | rejected | Detailed implementation lines 403–412 already forbid browser-supplied new_once.sessionId. Architecture repetition is optional, recorded in 192. |
| C07 | Nit | deferred | Issue 192; tracking issue is not an assignee. |
| C08 | Nit | deferred | Issue 192; comparison citation/presentation polish. |
| C09 | Nit | deferred | Issue 192; connect digest caveat to its comparison purpose or remove redundancy. |
| C10 | Nit | deferred | Issue 192; undefined upstream disclaimer. |
| C11 | Nit | deferred | Issue 192; observable language cleanup. |
| C12 | Nit | deferred | Issue 192; accurately state acknowledged-helper extension. |
| C13 | Major | deferred | Issue 190; name production mapper and browser classification/export owners; conflict/unknown never automatically remint. Must be implemented and tested before enabling creation. |
| C14 | Major | deferred | Issue 191; concrete persisted states, revisions, checked cleanup/replacement and failed-transition reload tests before enabling creation. |
| C15 | Major | deferred | Issue 191; exact fingerprint tuples/bytes/text treatment/vectors and future compatibility before enabling idempotent creation. |
| C16 | Major | deferred | Issue 191; group contracts, implementations and doubles into buildable phases with focused typecheck/test gates. |
| C17 | Major | deferred | Issue 191; preserve identities at provider open/detach/write boundaries with unrelated-mutation/reopen tests. |
| C18 | Major | deferred | Issue 191; generation-aware directory readiness and replacement-feed ordering tests. |

Totals: 0 resolved, 17 deferred, 1 rejected. This cycle applied no target edits. Earlier working-review fixes were committed before this cycle and are not counted as fixes to these findings. No child interruption, retry, not-run reviewer, or further round. Feature issue 187 remains gated; issues 188/189/192 are needs-decision follow-ups and 190/191 are gated acceptance prerequisites, not completed fixes.

Approval decision: approved by the user on 2026-11-21 with these explicit prerequisites. Issues 190–191 must be satisfied before manual creation is enabled; they remain open, not fixed. Issues 188–189 and 192 remain deferred follow-ups. Approval is based on this informed decision, not merely zero Blockers. No further review cycle or feature implementation was authorized in this step.

Review-evidence commit: 10e1658f6dc3fe68af59e66801c623a8b04d77f2. The approval commit retains only this cycle's intake, consolidated report and resolution; raw reports, snapshots and the earlier working cycle remain recoverable in that evidence commit.

## Implementation follow-through — 2026-11-21

A later explicit user request authorized implementation and a PR to main. The historical review
rows above are not rewritten as if those findings were already fixed during review. The delivered
implementation now addresses C01 and C13–C18 through issues 190–191: ambiguous persistence retains
identity, production conflict mapping and typed browser classification are explicit, the persisted
state machine and canonical bytes are concrete, provider copies preserve identities, directory facts
are generation-fenced, and focused checkpoint suites plus the complete repository gate pass.
See the owning design's implementation evidence for commands, counts and skips. PR review and a live
GUI smoke check remain under feature issue 187; the runtime GUI URL refused connection. C02–C05 and
C07–C12 remain deferred under 188/189/192, not silently treated as fixed. No child interruptions or
unapproved redesign/dependency changes occurred.
