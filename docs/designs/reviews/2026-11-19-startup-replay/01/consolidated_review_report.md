# Startup replay — consolidated review, cycle 01

Approval note (2026-11-19): the user approved the later author revision after the dispositions were
resolved. The verdict/findings below remain historical evidence for the frozen reviewed revision,
not a claim that the revised design was independently re-reviewed. Full raw reports are preserved in
review-evidence commit `3deab9e44f511c4e1100a65ffe670c6287797752`.

## Verdict

**Not ready for approval or implementation.** The review identifies a sealing integrity gap and
several unresolved architecture/acceptance contracts. The selected journal-authoritative, derived
SQLite direction is not disproved, but its safety, performance and complete implementation plan
have not been established.

Target: [proposed design](../../../2026-11-19-startup-replay.md), frozen SHA-256
`f7453c1fc49880c77de9e3add54628a519a6cfd233724c582d851cb1f89020d9`, lines 1–450.
FeatureRange 1–337; DetailedRange 338–450. The target was not edited during this cycle.

Five stages ran in order using 10 fresh-context definition invocations, 8 unique personas.
All 10 settled completed and reported completing their required reads. No reviewer was interrupted,
retried or recorded not run. Stage 6 read only the target and preserved its full paraphrases.
Reviewer read claims are self-reported, not independently audited read-tool evidence.

The 33 raw findings consolidate into **16 items: 1 blocker, 13 major, 2 nits**. One nit is rejected
in the disposition record; the remaining **15 items are unresolved**. Severity changes below are
parent synthesis, not retroactive changes to raw reviewer reports. No benchmark or prototype was run.

## Evidence

The raw reports are retained in the evidence commit rather than the approved tree:

- `zoom_out_report.md`: 3 zoom-out findings and 1 catalyst finding.
- `comprehension_report.md`: 2 findings plus complete paraphrases.
- `critic_report.md`: 3 design, 1 structural and 3 style findings.
- `intermediate_zoom_out_report.md`: 6 findings, incorporating earlier evidence.
- `implementation_readiness_report.md`: 6 readiness, 6 codebase and 2 style findings.

Read any with `git show 3deab9e44f511c4e1100a65ffe670c6287797752:docs/designs/reviews/2026-11-19-startup-replay/01/<filename>`.
Current retained records:

- [Intake](intake.md): revision, context, dispatch identities, settlement ledger and integrity checks.
- [Dispositions](resolution.md): item-by-item disposition; no fixes applied in this frozen cycle.

## Blocker

### R-01 — Prove seal continuity from validated bytes to materialized state

**Target lines:** 172–177, 287–289, 300–304. **Sources:** S7-D1, S8-Z2.

Shutdown currently hashes whatever journal bytes exist, then seals that inventory beside the current
SQLite database. A same-size historical edit or bit corruption during runtime can therefore be
included in a newly valid seal even though SQLite never applied those bytes. Next startup sees
matching hashes and can serve state that authoritative replay would reject or reconstruct differently.
No coherent attacker rewrite is required.

Specify an enforceable proof connecting the bytes originally validated/replayed, all accepted host
appends and the final inventory. Unexpected historical changes must prevent sealing. Include the
proof's retained state, races and shutdown cost; do not merely add another contemporaneous checksum.
Test mutation after startup but before close, preserving size/timestamps, and prove no valid seal is
published for divergent SQL state. Parent elevates the raw Major to Blocker because the current
protocol can certify a database inconsistent with its claimed authority.

## Major findings

### R-02 — Define one cache-failure downgrade policy

**Target lines:** 97–98, 208–212, 237–259, 293–298. **Sources:** IC-01, S7-D2, S8-Z3.

A verified cache may fail writable reopen; live SQL staging may fail before journal append. Neither
path completely specifies how valid journals remain available or what happens to the pending commit.
Pinned Pi treats commit rejection as Session-fatal, so restoring readable state alone is insufficient.
Define opening/staging/post-append/uncertain-authority states and their precise fallback behavior.
Any permitted retry must reuse detached storage batches once, never rerun tools or transaction
callbacks, and prove receipt/refusal equivalence. Do not silently convert every adapter defect into
a retry or weaken fail-closed restoration.

### R-03 — Isolate projection failure from serving-engine failure

**Target lines:** 255–259, 280–285, 360–363. **Sources:** S5-Z2, S8-Z4; related IR-04.

The proposal both retains stale-search rebuilding and requires full engine restoration after search
maintenance fails. Preserve the existing narrow stale/rebuild path for isolated projection failures;
prevent sealing while stale. Require engine restoration only when serving-state equivalence is
uncertain. Specify receipt behavior after journals have already stored the writes.

### R-04 — Protect journal disk headroom from optional acceleration

**Target lines:** 113–118, 280–285, 293–305, 448–450. **Sources:** S7-D3, S8-Z6.

Materialized revisions and fork-attributed FTS can fill the filesystem shared with journals. Reporting
cache failure does not reclaim space. Define a bounded disk-pressure policy that stops optional
construction/projection, preserves operating headroom and safely removes incomplete owned cache
files. A reserve value or its selection policy needs explicit ownership; do not invent a general
quota/maintenance service as the fix.

### R-05 — Put complete performance/soundness feasibility before production refactoring

**Target lines:** 197–205, 324–331, 342–367, 379–381. **Sources:** S5-Z1, S8-Z1.

Baseline timing and API conformance do not show that database/journal hashing, integrity checks,
readiness and sound sealing can meet the budget. Add a bounded measurement gate before replacing
the serving engine. Attribute admission/replay/cleanup costs and compare the candidate's complete
validation/readiness cost. The concrete duplicate replay deserves measurement, not automatic
selection of a different architecture. User choices remain choices, not performance evidence.

### R-06 — Make whole-lifecycle regressions an acceptance decision

**Target lines:** 116–118, 237–259, 300–306, 417–422, 448–450. **Sources:** S5-Z3, S8-Z5.

SQLite staging runs on every commit and sealing adds shutdown work, yet those costs are report-only.
A faster start can conceal worse interactive writes or slow selfdev reload/shutdown. Define the
representative commit/settlement/reload measurements and require user acceptance of material
regressions. Numerical limits are a user decision, not something this review has approved.

### R-07 — Resolve the small-store pass/fail rule

**Target lines:** 78–80, 108–112, 417–422.
**Sources:** C-01, S7-STYLE-01, S8-Z5, IR-06, S9-CB-06, STYLE-02.

“Approximately 6 s” and “no large regression” are not executable acceptance criteria. Specify an
allowed absolute/relative regression and statistic, or make the comparison a mandatory user-acceptance
gate with no implementer-declared pass. Do not quietly turn the existing preservation promise into
report-only measurement. Keep the clear large-store rule: every measured run must meet 10 s.

### R-08 — Specify the benchmark harness, fixture identity and readiness probes

**Target lines:** 364–367, 373–377, 410–422. **Sources:** C-02, IR-06, STYLE-01.

Name the harness file/command, isolated small-fixture source or reconstruction procedure, probe
selection/expected results and exact elapsed-time endpoint. “Known transcript/document and search
probes” leaves the implementer choosing what counts as usable. State whether every probe must
complete inside the ceiling. Preserve copy-only fixture access and separate filesystem-cache
conditions from application checkpoint validity. The fixture-locator Nit is merged into this Major
reproducibility item; it is not independently elevated.

### R-09 — Define the complete v1 persistent format and digest algorithms

**Target lines:** 159–177, 270–278, 347–355. **Sources:** IR-02, S9-CB-02.

Field categories are not a schema. Specify `da_` DDL/row types, keys, nullability, provenance,
representations, bounds and referential validation; exact seal nested types and compatibility values;
canonical inventory ordering/serialization; logical-chain domains and encodings; and test vectors.
Map each persisted fact to its existing routing/reference owner. Cache disposal does not eliminate
the need to define this durable compatibility boundary.

### R-10 — Define the engine/staging port and read-lifetime protocol

**Target lines:** 233–265, 345–359, 397–402, 444–445. **Sources:** IR-03, S9-CB-03.

Define result/error types, detached canonical-write ownership, accepted-prefix and sequence behavior,
replacement/close responsibility and stable phase transitions. The current `#writing` wait is not a
read drain: a read can already hold the old engine when restoration closes it. Define external read
leases and internal ungated reads so replacement cannot close in-use handles and canonicalization
cannot deadlock behind its own barrier. Suspend real asynchronous reads across replacement/close in
tests. A generic `Storage` substitution alone does not replace `prepareCommit` semantics.

### R-11 — Specify shared FTS connection and transaction ownership

**Target lines:** 280–285, 300–304, 360–363, 397–404. **Sources:** IR-04, S9-CB-04.

Current search owns a separate database, constructor DDL, transaction control and close. Specify
borrowed persistent/read-only versus owned-memory modes, who closes each handle, how projection
versions/rebuilds work and which operations own transactions. Prove no nested transaction, admission
write or search-disposal closure of the Pi database. R-03 covers failure policy; this item covers
the concrete ownership contract required to implement it.

### R-12 — Define diagnostics delivery across the storage/backend seam

**Target lines:** 223–229, 347–351, 360–366. **Sources:** IR-05, S9-CB-05.

Storage currently receives no reporting sink through its open options. Specify the diagnostic type,
API/exports and convenience/generation-open wiring; default behavior without a sink; reporter-exception
containment; and aggregation when cache validation misses and rebuilding also fails. Test that cache-only
reports remain nonfatal and preserve authoritative-error propagation.

### R-13 — Provide an exact phased file-change manifest

**Target lines:** 342–367, 424–428. **Sources:** IR-01, S9-CB-01.

List exact repository-relative Create/Modify/Delete paths for implementation, enumeration owners,
exports/composition, trust consumers, tests/helpers, benchmark harness and documentation. Assign each
path to its stable buildable phase and verification command. Generic sweeps and module basenames are
not an enforceable write boundary. Additional owners discovered later require an amendment, not an
open-ended adjacent refactor.

### R-14 — State the scope of pre-switch equivalence comparison

**Target lines:** 295–298. **Source:** S7-STYLE-02.

Specify whether runtime build validation is exhaustive or sampled; which public reads and historical
revision points it compares; which host maps/digests it covers; and the failure path before switching
engines. A test suite's broad coverage does not define the live cache-build comparison algorithm.

## Nits and disposition notes

### R-15 — Decision attribution source-link concern

**Target lines:** 74–90, 328–333. **Source:** S7-STRUCT-01 (raw Major).

The reviewer requests external linked evidence when alternatives are attributed to the user. Parent
disposition: **rejected as a required external-source demand**. The owning design's Decisions section
records direct user answers in this session, as required by repository governance; there need not be
an issue or PR. Technical reasons for excluding metadata trust, migration and unsupported private
restoration are also stated locally. An optional local anchor would improve navigation but does not
change the recorded decision or create a missing product approval. The original finding remains
unaltered in the critic report; its downgrade/rejection is explicit here.

### R-16 — Explain the unsupported API constraint concretely

**Target lines:** 326–327. **Source:** S7-STYLE-03.

Replace the subjective “not a maintainable storage contract” with the concrete limitation: private
fields are outside Pi's supported API and provide no compatible restoration guarantee. This is
wording only, not permission to choose private-field restoration.

## Raw-to-consolidated traceability

| Stage | Raw finding | Consolidated item(s) |
| --- | --- | --- |
| 5 | S5-Z1 | R-05 |
| 5 | S5-Z2 | R-03 |
| 5 | S5-Z3 | R-06 |
| 5 | IC-01 | R-02 |
| 6 | C-01 | R-07 |
| 6 | C-02 | R-08 |
| 7 | S7-D1 | R-01 |
| 7 | S7-D2 | R-02 |
| 7 | S7-D3 | R-04 |
| 7 | S7-STRUCT-01 | R-15 |
| 7 | S7-STYLE-01 | R-07 |
| 7 | S7-STYLE-02 | R-14 |
| 7 | S7-STYLE-03 | R-16 |
| 8 | S8-Z1 | R-05 |
| 8 | S8-Z2 | R-01 |
| 8 | S8-Z3 | R-02 |
| 8 | S8-Z4 | R-03 |
| 8 | S8-Z5 | R-06, R-07 |
| 8 | S8-Z6 | R-04 |
| 9 | IR-01 | R-13 |
| 9 | IR-02 | R-09 |
| 9 | IR-03 | R-10 |
| 9 | IR-04 | R-03, R-11 |
| 9 | IR-05 | R-12 |
| 9 | IR-06 | R-07, R-08 |
| 9 | S9-CB-01 | R-13 |
| 9 | S9-CB-02 | R-09 |
| 9 | S9-CB-03 | R-10 |
| 9 | S9-CB-04 | R-11 |
| 9 | S9-CB-05 | R-12 |
| 9 | S9-CB-06 | R-07 |
| 9 | STYLE-01 | R-08 |
| 9 | STYLE-02 | R-07 |

## Next action and limits

Revise the design before requesting approval. R-01 is a safety correction; acceptance thresholds,
disk-reserve policy and any architecture change need the user's decision where not already settled.
Do not treat advisory fallback suggestions as automatic permission to retry a storage operation.
No second review cycle runs without an explicit user direction. This cycle's evidence is not a
benchmark, a source change, implementation authorization or an approval commit.

STORE-1 remains gated on design approval. IM-1 and IM-2 remain unchanged. All review artifacts remain
in the in-flight cycle while the target is proposed; the required evidence/approval commits have
not been made by this review run.
