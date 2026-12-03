# Consolidated review — selected committed history, Cycle 04

## Verdict

**Not ready for approval or implementation under the zero-decision rule.** All ten fresh-context reviewers completed the five-stage consolidated preset. Required reads were self-reported complete; 0 interruptions, retries or not-run reviewers. Two reviewers issued no finding IDs; that is not evidence of whole-design approval.

Raw findings: **27 — 0 Blockers, 23 Majors, 4 Nits**. Consolidated: **14 — 0 Blockers, 11 Majors, 3 Nits**. Every raw ID maps exactly once; 0 dropped, duplicate or unknown IDs. Severity is retained at the highest level within each merged action; the lane-identity nit joins its related major rather than becoming a separate task.

Frozen target SHA-256: `6600033b3b6e6afd3ff858be0d155e9df7b6366e04d6ac9139326a40c8486e55`. HEAD: `c84b4a7d4062eb077d46ec01c842b8b14a9b1706`. See [intake](intake.md), [frozen original bytes](context/target.md.txt) and [dispositions](resolution.md). The [owning draft](../../../2026-11-22-session-owned-journals.md) was NOT edited. This cycle does not alter the original targets/verdicts or later author claims of prior cycles.

The unspecified production source is an intentional separate gate, not a newly discovered approval defect. No reviewer requires abandoning journal authority, the single writer/local user, Pi 1.6.0/no fork or localhost Chord. The main remaining problems are executable experiment/authorization ordering and incomplete shared contracts. B remains optional and source-gated; no experiment or B implementation was commissioned.

## Consolidated actions

### C04-01 — Major — Separate modeled-hypothesis advancement from measured acceptance

**Raw evidence:** `S5-ZO-1`, `S8-ZO-1`. **Scope:** Target 123–128, 391–401, 531–533, 1344–1349, 1446–1449.

Four structural/layout/cold alternatives produce modeled bounds, while measured replay/projection can qualify for the downstream gate. The report has no explicit advancement outcome for a promising but not yet built root-problem alternative. A scientifically valid no-candidate-qualified result therefore conflates a rejected hypothesis with one awaiting its first experiment.

**Required disposition/action:** Define the distinct permission/decision, if any, that qualified structural bounds and original-sequence smoke evidence can support. Keep the agreed measured 10× threshold intact; changing what it gates requires the user's decision, not an implementer's reinterpretation.

**Verification of resolution:** An example with promising modeled ownership bounds but no measured implementation has a deterministic report/decision outcome, distinct from both measured eligibility and a failed hypothesis. No modeled RSS claim is introduced.

### C04-02 — Major — Make A0 independently executable before A2/A3

**Raw evidence:** `S5-ZO-3`, `S8-ZO-2`, `S9-CD-1`, `S9-SY-1`. **Scope:** Target 334–389, 1091–1105, 1244–1284, 1577–1586.

A0 requires complete raw/snapshot verdicts, semantic inventory and modeled bounds for all candidates, while manifest construction, closure/DTO algorithms, projection and full fixture work are assigned to later checkpoints. The existing replay engine stages supplied batches; it does not supply those missing census algorithms. The first cheap rejection checkpoint has no precise independently complete subset.

**Required disposition/action:** Choose an exact A0 operation/fixture/output set and state what A2/A3 add. Either assign the necessary reference algorithms to A0 explicitly or narrow its first exit to structural capture/subset/lower-bound evidence. Inventory unsupported R/C semantics immediately without claiming their qualification; defer extractors only under an explicit rule.

**Verification of resolution:** A0 has a runnable exit test and a finite work/allowlist definition that does not depend on unfinished A2/A3 code. Unknown R/C semantics cannot produce optimistic bounds or invalidate an independently qualified H result.

### C04-03 — Major — Close copy-mode and selected-session measurement identity

**Raw evidence:** `S6-C-1`, `S9-IR-1`, `S9-CD-3`, `S9-SY-4`. **Scope:** Target 159–161, 199–208, 265–273, 479–520, 1253–1256, 1298–1299, 1380–1444.

Copy mode has no synthetic scenario, but every cell requires the closed synthetic scenario vocabulary. Multiple selections are supported, while snapshots and sample hashes are singular and cell identity has no session/selection-set dimension. The earlier cell tuple includes lane, but the serialized cell and deterministic ID omit it. These omissions change measurement work, attribution and eligibility, not just labels.

**Required disposition/action:** Specify the operator-copy discriminator, per-session versus aggregate execution/output rule, child/limit reset scope, fingerprint and pair identity, and one canonical cell-key definition including either explicit lane or a fixed derivation. Do not invent a synthetic scenario label for operator data.

**Verification of resolution:** Strict round-trip and missing/duplicate-cell tests cover a real-copy query with two selected sessions sharing ancestors, both selections measured without omission, correct resource accounting, deterministic hashes and collision-free identities. The lower-severity lane nit is merged here because it belongs to the same identity contract.

### C04-04 — Major — Assign canonical range membership proof without forbidden reads

**Raw evidence:** `S9-IR-2`, `S9-CD-4`. **Scope:** Target 1112–1180, 1593–1598; existing zstd-frames.ts scanner.

The reader accepts arbitrary spans and promises to reject non-units, but receives no validated unit inventory. A valid JSON suffix or embedded frame-like span can pass local decoding without proving canonical journal membership. Rediscovering membership by probing prior bytes or scanning from the start violates the independently required physical-unit set F.

**Required disposition/action:** Specify preparation's membership authority and how it reaches the measured reader, or narrow reader validation explicitly to local span/frame checks on caller-proven canonical locators. Keep the reader stateless/bounded and preserve checksum, containment and actual-I/O accounting.

**Verification of resolution:** Tests cover an interior JSONL suffix, an embedded frame-like span and a selected record after an unnecessary record. Canonical rejection/proof semantics are explicit and validation performs zero requests/decode outside F.

### C04-05 — Major — Include the required layout parser in A0's barrel contract

**Raw evidence:** `S9-CD-2`. **Scope:** Target 220–222, 1074, 1083–1097; session-layout.ts:54–64 and host-storage/src/index.ts:16–31.

Scripts must reuse the existing journal-name grammar through the storage barrel, but the exact export list omits parseJournalFileName and its result type. The parser exists but is not public; the directory probe does not expose per-file inventory classification.

**Required disposition/action:** Name the parser and required public type in the exact A0 exports, using it for per-file classification and retaining the directory-level probe for its distinct verdict. Do not duplicate grammar or authorize a deep import implicitly.

**Verification of resolution:** A script imports the required classification surface only from the barrel; tests retain generation/encoding recognition and unsupported-name rejection.

### C04-06 — Major — Remove B's preimplementation evidence cycle

**Raw evidence:** `S6-C-2`, `S7-D-1`, `S8-ZO-4`. **Scope:** Target 128, 1004–1023, 1057–1062, 1490–1497, 1524–1530, 1662–1669.

The user must compare actual unpaused browser benefit, runnable time and whole-host cost before authorizing B implementation, but B4 produces those measurements only after B1–B3 integration. Offline A and source approval cannot supply that browser evidence. No executable authorization sequence reaches the gate.

**Required disposition/action:** The user must choose a bounded separately authorized feasibility integration or a provisional order decision with a later stop/deliver gate. Define the allowed work and disposal expectations; retain the independent production-source proof requirement. A test source is never production authority.

**Verification of resolution:** A step-by-step authorization/evidence timeline obtains the required real-main evidence without silently implementing unapproved B or replacing unpaused endpoints with offline/ready-fixture proxies.

### C04-07 — Major — Resolve eager historical prompt retention versus window-aware materialization

**Raw evidence:** `S5-ZO-2`, `S8-ZO-3`. **Scope:** Target 589–595, 779–781, 1231–1235, 1524–1526; present.ts:355–378, 884–983.

The proposed once-per-lease full fold retains all prompt epochs/inspection snapshots before windowing. The existing presenter already advances prompt state over the whole sequence while materializing prompt copies only for visible requests. Eager derived retention can consume B's budget or cause fallbacks for unseen pages without measured paging benefit.

**Required disposition/action:** This challenges an explicit prior maintainer choice and is NOT permission to reverse it. Obtain a disposition: retain the documented trade-off, define window-aware derived materialization consistent with the selected correctness policy, or authorize bounded re-folding on user page requests. Do not add a prefix-summary subsystem or weaken whole-history facts.

**Verification of resolution:** State exactly what derived prompt state is retained/charged and why. Test long histories with many prompt epochs and a small visible window, cross-window prompt correctness and typed limit fallback. Reuse the owning fold instead of duplicating it.

### C04-08 — Major — Specify gateway and browser history adapter interfaces

**Raw evidence:** `S9-IR-3`, `S9-CD-5`. **Scope:** Target 549–587, 672–708, 941–976, 1491–1494, 1524–1528, 1624–1633; gateway port.ts:212–223 and client connect.ts:52–62/client.ts:118–248.

Source lease and wire schemas do not determine the missing coordinator-to-gateway, LocalLink acquisition and Pi/Chord-free LocalClient facade contracts. UUID, watch, abort, terminal-loss and release ownership are unspecified. Mandatory versus optional controller additions also affect structural adapters such as session-actions.test.ts outside the stated B2 boundary.

**Required disposition/action:** Publish exact shared interface additions, outcomes and disposer/cancellation semantics, plus an ownership table from coordinator through the public LocalClient. Select absent-capability behavior and inventory every structural adapter against that choice before finalizing checkpoint allowlists.

**Verification of resolution:** Adapter-level tests prove one acquisition/watch/release chain, terminal loss, caller cancellation and optional-history-only failure isolation through LocalClient. No Chord reference leaks into the app and all affected adapters remain buildable at their checkpoint.

### C04-09 — Major — Define B4's executable real-main benchmark contract

**Raw evidence:** `S9-IR-4`, `S9-CD-6`. **Scope:** Target 1004–1012, 1497, 1528–1529, 1571, 1667–1674; perf-browser.ts:67–143 and main.ts:28–43,108,153–189.

B4 names files and observations but not the new lane's command/options, input mapping, source injection, runtime pause/release seam, timing origins, evidence schema or validity rules. The existing runner is ready-only and runMain has no required pause/source controls; this requires new orchestration design.

**Required disposition/action:** Specify the closed CLI/report additions and B2 test seams, isolated corpus/selection setup, pre-runtime-ready witness, release owner, milestones, RSS/source counters, timeouts/refusals and failed-attempt retention. Leave the current ready-only lane unchanged.

**Verification of resolution:** Parser/report tests and one real-main test show history before the explicit runtime release, followed by runnable readiness in the same invocation; unpaused comparisons share inputs and have explicit valid/invalid outcomes.

### C04-10 — Major — Define report path namespaces per field

**Raw evidence:** `S9-SY-2`. **Scope:** Target 1353–1355, 1362–1367, 1422–1423, 1451–1453.

The blanket output-relative rule also appears to govern source failure files and code-digest keys. Output artifacts, captured input files, invocation/output-installation failures and repository code do not share a path base. Diagnostics can therefore name the wrong file or incompatible producer conventions.

**Required disposition/action:** Define a base/tag and normalization/containment rule for each path-bearing field, including failures outside a completed capture. Preserve separation between source inputs and owned output installation.

**Verification of resolution:** Round-trip tests distinguish capture-relative source, repository code, output artifact and invocation/output failure locations without ambiguous or escaping paths.

### C04-11 — Major — Replace the unnamed diagnostic redaction policy

**Raw evidence:** `S9-SY-3`. **Scope:** Target 1354–1355, 1451–1452; existing inspection/replay diagnostics do not define this policy.

The normative existing-redaction-policy reference names no owner/function. Length bounds do not prevent parser errors or nested exception causes from containing source records or credentials. Implementers must guess what can be serialized.

**Required disposition/action:** Name a suitable existing policy and permitted import, or define script-local constructed diagnostics and cause handling precisely within the current allowlist. Do not serialize arbitrary bounded Error.message text as a substitute for redaction.

**Verification of resolution:** Tests cover parser snippets and nested causes containing payload/credential-like sentinels, while preserving stable code and useful file/field coordinates with no source-content leak.

### C04-12 — Nit — Move dated revision authority out of the feature overview

**Raw evidence:** `S7-SY-1`. **Scope:** Target 63–66.

The prior revision's no-Cycle-04 restriction reads as a current prohibition even after a later user direction. It duplicates technical approval gates and ages independently of the design.

**Required disposition/action:** In a later authorized edit, retain draft/technical gates and move revision-specific action authority to the resolution/intake record.

**Verification of resolution:** The standalone overview has no stale numbered-cycle prohibition; historical authority remains rereadable in the prior resolution.

### C04-13 — Nit — Remove repeated header-only rail rejection narration

**Raw evidence:** `S7-SY-2`. **Scope:** Target 91, 111, 1000–1002, 1023–1024, 1042.

Repeated not-reopened statements obscure the actual navigation contract without adding a separate implementation decision.

**Required disposition/action:** Keep concrete navigation behavior and the sourced alternative rationale; remove redundant rejection restatements in a later authorized edit.

**Verification of resolution:** The rejected alternative has one rationale owner and the operative navigation requirements remain explicit.

### C04-14 — Nit — Calibrate the cold-tier summary to its evidence boundary

**Raw evidence:** `S7-SY-3`. **Scope:** Target 1049 versus 381–389.

Safe active-set constraints can imply production-eviction safety that the detailed qualified persisted-dependency census explicitly does not establish.

**Required disposition/action:** Use qualified persisted-dependency retention wording, keeping separate recovery, scheduling/search and reattachment obligations.

**Verification of resolution:** The alternatives summary makes no stronger safety claim than the actual census qualification.

## Traceability matrix

| Raw finding | Raw severity | Consolidated action |
| --- | --- | --- |
| S5-ZO-1 | Major | C04-01 |
| S5-ZO-2 | Major | C04-07 |
| S5-ZO-3 | Major | C04-02 |
| S6-C-1 | Major | C04-03 |
| S6-C-2 | Major | C04-06 |
| S7-D-1 | Major | C04-06 |
| S7-SY-1 | Nit | C04-12 |
| S7-SY-2 | Nit | C04-13 |
| S7-SY-3 | Nit | C04-14 |
| S8-ZO-1 | Major | C04-01 |
| S8-ZO-2 | Major | C04-02 |
| S8-ZO-3 | Major | C04-07 |
| S8-ZO-4 | Major | C04-06 |
| S9-IR-1 | Major | C04-03 |
| S9-IR-2 | Major | C04-04 |
| S9-IR-3 | Major | C04-08 |
| S9-IR-4 | Major | C04-09 |
| S9-CD-1 | Major | C04-02 |
| S9-CD-2 | Major | C04-05 |
| S9-CD-3 | Major | C04-03 |
| S9-CD-4 | Major | C04-04 |
| S9-CD-5 | Major | C04-08 |
| S9-CD-6 | Major | C04-09 |
| S9-SY-1 | Major | C04-02 |
| S9-SY-2 | Major | C04-10 |
| S9-SY-3 | Major | C04-11 |
| S9-SY-4 | Nit | C04-03 |

## Stage evidence and synthesis boundaries

The raw stage reports were removed from the tree by the approval retention rule. They remain recoverable
from review-evidence commit `5d1dde6738367f01f71d953549549597fd8bb645`.

- Initial zoom out: 3 Majors; inventive-catalyst reported no false compromise and no IDs.
- Comprehension: complete two-part paraphrase retained, 2 Majors.
- Critic: 1 Major and 3 Nits; structural reviewer reported no consequential structural findings.
- Intermediate zoom out: 4 Majors, reinforcing earlier architectural concerns rather than adding four independent defects.
- Implementation readiness: 13 Majors and 1 Nit across three reviewers; source evidence grounds missing API/export/benchmark contracts.

The parent deduplicated overlapping reports, checked representative source claims and grouped identity/path/redaction concerns by their actual owner. It did not run a same-context substitute review or resolve findings by editing the frozen design. C04-07 is explicitly a challenge to an earlier chosen trade-off; only a later user disposition can retain or revise it.

## Next allowed action

Inspect these findings and choose/authorize a separate author-resolution pass. Start with the measurement identity and A0/advancement sequence; then close range/export/report contracts and B's authorization/adapter/benchmark boundaries without reopening the root constraints unnecessarily. The review itself approves no rewrite, capability, dependency, production source or implementation. All items are deferred in resolution.md. No Cycle 05 or commit is authorized. Full-gate and integrity outcomes are recorded in intake.md and resolution.md; this report is not a green repository gate.
