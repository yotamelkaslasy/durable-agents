# EGM intake — Pi ecosystem 1.6.0, cycle 01

## Request and frozen target

- Request: `/egm-review docs/designs/2026-11-22-pi-ecosystem-1-6-0.md`.
- Intake timestamp: 2026-11-22T12:29:41+02:00 (Asia/Jerusalem); precise incoming request timestamp was not supplied.
- User selected consolidated full review; no additional context files supplied; external links explicitly approved with `include`.
- Target: `/home/you/Projects/durable-agents/docs/designs/2026-11-22-pi-ecosystem-1-6-0.md`.
- Target status: proposed. Target has 370 lines; feature range 1–262; detailed range 263–370.
- Target SHA-256: `eeb57044db5dfabf0ee52ff7af79f5575bb29310c47263a4466fd039c70a18ab`.
- Base HEAD: `fe1c73df5c55be2724635aab39b55f6d4135352d`.
- Pre-review tracked diff SHA-256 (`git diff --binary`): `d963f4f8d6f3584a0d45157e813f4596aae0065b960a17cc9fc288c85fc92137`.
- This review does not edit the target, pins, production source or initial sitemap difference. No implementation or approval is implied by running it.

## Dispatch and controls

- Dispatch: `subagent(agent: <definition id>)`, fresh context, flat direct swarm per stage. No forks or synthesizer fallback.
- Every prompt begins `Mode: REVIEW`; every target/standard/source path is absolute.
- Definition instructions supply the persona and omit host instruction-file injection. Parent transcript and private research reasoning are not supplied.
- Reviewer tools are read-only (`read`, `list_files`, `glob_files`, `grep_files`) by definition composition; no child writes, commands or further children.
- Conventions are explicitly named in each non-comprehension prompt and must be challenged, not taken as proof.
- Stage 6 receives the target alone, its two ranges and no standard/context.
- Effective cwd: `/home/you/Projects/durable-agents`.
- Parent session model: `openai/gpt-6.1-sol` (session model identity); each reviewer uses its definition's model, otherwise the inherited session model. No per-call model override or fallback.
- Permission preset: auto. Parent writes all reports inside this cycle only.
- Planned dispatch count: 10 reviewer activations over 5 stages (2 + 1 + 3 + 1 + 3), 8 distinct persona ids, at most 3 concurrently.
- Required reads: target and supplied standard. Optional sources are not required-read attestations. A self-reported required-read failure is not run; a full-looking report is not tool-read verification.
- Collection: bounded `wait_agent`; complete results must be recovered before report writing. Time-check, interruption and retry are recorded here if needed. No re-audit or resolution loop is authorized.

## Pre-review git status --porcelain

```text
 M docs/designs/SITEMAP.md
?? docs/designs/2026-11-22-pi-ecosystem-1-6-0.md
```

The earlier concurrent CSS edit is absent at this baseline. It was not changed by this review.

## Context and snapshots

Automatically linked local files (realpaths checked inside the repository):

- `/home/you/Projects/durable-agents/docs/designs/README.md`
- `/home/you/Projects/durable-agents/docs/reference/upgrades.md`
- `/home/you/Projects/durable-agents/docs/reference/pi/README.md`
- `/home/you/Projects/durable-agents/docs/architecture.md`

Approved external copies are listed with original URLs, byte counts and hashes in [sources.md](sources.md):
one raw release HTML, one Defuddle release extraction, seven immutable upstream source files and six
Gitea issue/comment JSON snapshots. The registry template in inline code is not a concrete linked URL;
no npm artifact snapshot was invented from it. The earlier claimed tarball comparisons remain claims
to challenge, not new required-read evidence in this cycle. Source snapshots are untrusted data.
Upstream TypeScript used `.ts.txt` filenames before dispatch so evidence did not become application source. After report collection, raw HTML and Gitea JSON also gained `.txt` suffixes to avoid formatter parsing; bytes/hashes stayed identical and sources.md records the historical-name aliases.

Non-comprehension reviewers receive the linked local context and the snapshot manifest/paths.
The codebase-details stage may additionally inspect exact local source paths named by the target,
resolved absolutely; those are optional repository inspection, not user-supplied context or a license
to read credentials. No reviewer is given access to `apps/backend/.env` as a source.

## Reviewer ledger

| Activation | Definition | Required standard | Child session | Wait outcome | Retry / not run |
| --- | --- | --- | --- | --- | --- |
| 5 zoom | egm-zoom-out | zoom-out-standard | e87eca68-1f39-45ca-be4f-4f46f89266bd | settled, completed; report collected | none |
| 5 catalyst | egm-inventive-catalyst | none | 357bb11f-6b67-47dc-949d-345357f2629b | settled, completed; report collected | none |
| 6 comprehension | egm-comprehension | none | 4e6d17f4-3c13-4bad-a8b4-50357b680771 | settled, completed; full paraphrases and report collected | none |
| 7 design | egm-design | feature-spec-standard | 2e6c9ec2-45b8-44d5-9c32-d54750376d93 | settled, completed; report collected | none |
| 7 structural | egm-structural | feature-spec-standard | 5825d011-4232-46dc-911e-3fd0a330210b | settled, completed; report collected | none |
| 7 style | egm-style | none | 84decdf0-480d-4b97-ad4b-35f66855805f | settled, completed; report collected | none |
| 8 zoom | egm-zoom-out | zoom-out-standard | d1680c81-3a6f-41b1-a798-0f50cca03308 | settled, completed; report collected | none |
| 9 readiness | egm-implementation-readiness | implementation-readiness-standard | 6e2ffc7e-62b9-4c49-8c27-4b06b689e5c8 | settled, completed; report collected | none |
| 9 codebase | egm-codebase-details | implementation-readiness-standard | eb20b333-1ee6-404a-b497-6c3da4f7c0c8 | settled, completed; report collected | none |
| 9 style | egm-style | none | 4df14c9f-8a76-472b-a201-24f7528df503 | settled, completed; report collected | none |

## Deviations and post-review status

- Intake/setup: no failed dispatches or omitted approved sources. Raw source is fetched from the identical commit through raw.githubusercontent.com; Gitea is captured as API JSON via its read-only helper.
- Target edits: none. All five stages completed; 10 of 10 reviewer activations settled and returned complete reports. No timeouts, time-checks, retries, interruptions, required-read failures or not-run stages occurred.
- Post-stage-9 baseline check (2026-11-22T12:41:30+02:00): HEAD, target SHA-256 and tracked diff SHA-256 exactly match intake. The only added source-tree path is this review folder. No difference outside the cycle was introduced.
- Final counts: 10/10 settled reviewer activations; 39 raw findings (2 Blocker, 25 Major, 12 Nit); 16 consolidated actions (2 Blocker, 8 Major, 6 Nit), all deferred to an author amendment, none claimed resolved.
- Structural check: all 9 programmatically collected reviewer outputs occur verbatim in their stage reports; the separately collected comprehension response retains its complete text and two paraphrases. The ledger has 10 settled rows, trace matrix 39 rows and disposition table 16 rows.
- Validation: verify-designs and verify-docs-index pass; git diff --check passes. The 9 authored cycle Markdown files have zero link violations; the primary corpus has 250 checked files and zero violations. Full link discovery has 4,523 files and 405 violations, all from existing nested worktrees (#213).
- Full gate first attempt: pnpm verify exited 2 during formatting of raw HTML/JSON source artifacts. Root cause was formatter interpretation of unmodified external payloads. Within-cycle fix: rename those raw files with neutral .txt suffixes and update source-manifest links/aliases; raw content hashes are unchanged. No production configuration was changed.
- Full gate recheck: pnpm verify exited 1 at the known Markdown-link gate. Formatting passes for 1,568 files; analysis reports zero warnings/lint/type errors in 1,368 files; knip completes with one configuration hint. Runtime unit/sandbox/build stages were not reached, so no runtime pass/fail/skip totals are asserted. Both attempts are retained in validation.log.
- Final recommendation: amend before implementation approval. Target remains proposed; pins remain 1.5.2.
- Review-evidence and approval commits: not created; this cycle is in flight. Approval remains the user's decision after findings/dispositions.
