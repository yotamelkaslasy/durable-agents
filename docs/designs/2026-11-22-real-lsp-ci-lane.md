# A pinned real-vtsls lane in CI

Status: draft
Date: 2026-11-22
Author: Yotam Elkaslasy

Tracking: [issue #97](https://github.com/yotamelkaslasy/durable-agents/issues)

## Overview

`pnpm test:real-lsp` starts one real vtsls and checks a known type error and syntax error, but only
a person runs it. The script sits outside the gate (`package.json:24,33`); CI runs only check, test
and build (`.github/workflows/ci.yml:54-160`); and the committed probe re-reads a recorded 0.3.0
transcript (`packages/host-lsp/src/stdio/fixtures/tsserver-diagnostics-probe.test.ts:86-118`), so it
pins the recorded JSON, not the binary that will run.

This record pins `@vtsls/language-server` at exactly 0.3.0 as a root devDependency (the lockfile
carries the integrity and the transitive `@vtsls/language-service` 0.3.0, whose exact `typescript`
dependency is the tsserver under test), runs the existing lane as an always-on step in the required
`test` job, and adds one thin guard that refuses a missing or wrong-version binary before the suite;
the probe and the real-server test stay unchanged.

## The Problem

- The only automatic evidence is fixed JSON. `tsserver-diagnostics-probe.test.ts:87-88` asserts the
  transcript says `vtsls 0.3.0`; it never starts a server. A later vtsls that moves a range, renames
  a command argument or drops `typescript.tsserverRequest` passes that suite, even though the
  normaliser turns a moved envelope into `LSP_MALFORMED_RESPONSE`
  (`tsserver-diagnostics-probe.test.ts:150-155`).
- The real lane is manual. `lsp.test.ts:268-331` is gated by `LSP_REAL_SERVER=1` (`:258`), and
  `package.json:24` is its only entry point; `pnpm verify` omits it (`package.json:33`), so a
  dependency bump can change the answer without a required check noticing.
- The binary is unpinned. The test spawns the bare name `vtsls` (`lsp.test.ts:284-291`), which the
  backend resolves on `PATH` at the first query (`packages/host-lsp/README.md:15`,
  `src/stdio/host.ts:273-340`). This workstation's Vite+ install provides 0.3.0, but that path is
  host-specific and not assumed in CI.

## Goals

- Every PR and `main` push runs the real lane with no human invocation, using one exact vtsls
  version installed by `vp install`, and reports the binary, tsserver and Node it exercised.
- A missing binary, a wrong version, or a changed response fails loudly and names what diverged.
- No fourth job, no change to the runner's capacity-3 shape, and no branch-protection edit.
- The fixed-JSON probe and the existing real-server test keep their current content.

## Non-Goals

- Replacing or regenerating the committed probe; it remains the recorded baseline.
- Vendoring a tarball, publishing one to the Gitea package registry, or mirroring npm.
- Pinning Node to the probe's 24.22.1; the lane runs on the project's CI Node.
- Making `pnpm verify` require vtsls everywhere, or changing the LSP seam, settings or Settings page.

## Open Questions

1. **Dependency approval.** The plan adds one root devDependency, about 25 MB unpacked (registry
   metadata), to every `vp install` and developer checkout. Approve it, or require a job-local
   install with a committed mini-lockfile? Recommendation: approve it; it is the only option whose
   integrity lives in the reviewed lockfile.
2. **Required-check latency.** The always-on step lengthens every PR's required `ci / test` run by
   the lane's unmeasured runtime (the first run records it). Accept that, or move the lane to a
   non-required job? Recommendation: accept it; a non-required job cannot gate a merge, and a
   required fourth job queues at capacity 3.
3. **Renovate.** Leave `@vtsls/language-server` unmanaged so pin and probe move in one deliberate
   commit, or let Renovate bump it and treat the lane as the acceptance test? Recommendation:
   unmanaged until the lane has one green cycle.
4. **Node floor.** The probe recorded Node 24.22.1 (`tsserver-diagnostics.json:3`); CI runs the
   `>=26.13.0` floor (`package.json:51-53`). If the first run disagrees only there, record a new
   probe under the CI Node or pin Node for this lane. Recommendation: run the CI Node and treat a
   Node-caused difference as real drift until proven otherwise.

## Technical Plan (Architecture)

### The pin (D1)

Root `package.json` gains `"@vtsls/language-server": "0.3.0"` under `devDependencies` (no caret, no
catalog entry). `vp install` already runs in all three jobs (`.github/workflows/ci.yml:75-76`,
`:119-120`, `:151-152`) and resolves the reviewed `pnpm-lock.yaml`, which records the registry
integrity and the transitive `@vtsls/language-service@0.3.0`; that package's exact `typescript@5.9.3`
dependency is the tsserver under test (npm metadata), separate from the workspace's
`typescript: 7.0.2` catalog pin (`pnpm-workspace.yaml:78`). The bin is `vtsls`; pnpm puts
`node_modules/.bin` on a script's PATH.

The guard prepends `<repo>/node_modules/.bin` and runs that exact `vtsls --version` before the
suite, so the test's bare `vtsls` cannot find a host or image copy. The local 0.3.0 binary prints
`0.3.0` (verified 2026-11-22); empty output or a non-zero exit is a failed read. Vite+'s managed
vtsls is not the pin: it lives under the Vite+ data directory and moves with the toolchain.

### The lane (D2)

The `test` job gains one step after `Test` (`ci.yml:124-125`): `pnpm test:real-lsp:ci`. The new root
script calls a committed `scripts/real-lsp-ci.ts` guard and then the unchanged
`pnpm test:real-lsp` (which still sets `LSP_REAL_SERVER=1`). No `if:` or path filter: a step that
sometimes does not run cannot be a required check. The step inherits `timeout-minutes: 30`
(`ci.yml:105`); the guard also spawns the suite detached and terminates its process group after
300 s, ten times the 30 s readiness budget (`packages/host-lsp/README.md:18`). The lane reports
through the existing `ci / test*` context on `main` (`.agents/skills/gitea-local/SKILL.md:32-34`):
no new status context, no branch-protection edit, no capacity change — the runner still has three
slots (`ci.yml:1-5`, `reference/actions.md:27`). No cache step: vtsls rides the existing install
(`reference/actions.md:241-251`).

### The drift signal (D3)

Two checks, each owning one fact:

- **Version.** The guard reads the expected version from the root `package.json` entry and compares
  it with `vtsls --version`. A missing binary fails before the suite with a message naming
  `@vtsls/language-server` and `vp install`; a mismatch fails naming expected and actual. No skip.
- **Response shape.** The unchanged real-server test asserts the live answer: codes `2322` and
  `1109`, their exact zero-based ranges, severities and message fragments, and that a second call
  after an edit no longer reports them (`lsp.test.ts:304-325`). The normaliser turns a moved
  envelope into `LSP_MALFORMED_RESPONSE`; this is the schema assertion, with no second schema and no
  reading of the fixed JSON.

Before the suite the guard prints one banner: expected pin, actual `vtsls --version`, the resolved
`typescript` version from the language-service install, and `node --version`. On failure it prints
the banner again and exits non-zero after the runner's first failing assertion, so the first
divergence is attributable without duplicating the probe. Installation failure fails `vp install`;
a missing or wrong binary fails the guard; a shape change fails the test. Nothing skips: the rule
that misconfiguration fails loudly applies at every boundary.

## Alternatives Considered

| Alternative | Why not |
| --- | --- |
| Separate `real-lsp` job, not required | A fourth job waits for a slot at capacity 3, adds tail latency, and a red job that cannot block merge does not gate drift. |
| Separate required job | Same queue cost plus a Gitea branch-protection edit; a path-filtered required job can leave its context missing and block unrelated merges. |
| Job-local `npm install --prefix` | Leaves developer installs untouched, but puts no integrity in the reviewed lockfile, duplicates the version in the workflow, and adds a fresh install per run. |
| Vite+ managed vtsls | Version follows the toolchain, not this repository; provisioning in a fresh job container is unverified. |
| Add the lane to `pnpm verify` | Makes every local gate and every machine need vtsls; the local script and the CI gate can stay distinct. |

## Detailed Implementation Plan

1. `package.json`: add the exact devDependency and `"test:real-lsp:ci": "vpx scripts/real-lsp-ci.ts"`;
   commit the lockfile and admit the package in `knip.json` (`ignoreDependencies`; only its bin is used).
2. `scripts/real-lsp-ci.ts`: resolve and version-check the bin, print the banner, spawn
   `pnpm run test:real-lsp` with the pinned bin directory first on PATH and a 300 s process-group
   timeout, and rethrow a non-zero exit.
3. `scripts/real-lsp-ci.test.ts`: unit-test the guard with temporary fake bins — missing, wrong
   version, unreadable version, and matching version — without a real vtsls.
4. `.github/workflows/ci.yml`: add the one step after `Test`; no new job and no new trigger. Extend
   `scripts/ci-workflow.test.ts` with the command in `TEST_COMMANDS`, keeping `EXPECTED_JOBS` as
   check/test/build.
5. Documentation: state the CI test command where CI commands are listed.

## Verification Plan

- `pnpm verify` passes with the dependency installed; `pnpm test:real-lsp:ci` passes and its banner
  reports `vtsls 0.3.0`, the expected TypeScript 5.9.3 and the local Node.
- Negative paths: hide `node_modules/.bin/vtsls` → the guard fails and names the package; a fake bin
  printing `0.2.0` → the mismatch names both versions; a fake bin exiting non-zero → the version read
  fails; a fake bin that hangs → the 300 s process-group timeout fails the step.
- `scripts/real-lsp-ci.test.ts` covers those paths without network, and `scripts/ci-workflow.test.ts`
  accepts the one added command.
- The first PR run shows one `ci / test` context, no new job, and the lane's duration in the log;
  `gitea pr checks` still lists only check/test/build, and a branch-protection read confirms the
  required contexts are unchanged (`ci / check*`, `ci / test*`, `ci / build*`).

## Risks and Mitigations

- **Every PR pays the lane.** It sits in the required test job by design; the 300 s and 30 min bounds
  cap the damage, and the first run records the duration. Moving it out later changes the gate.
- **A dependency bump breaks the lane.** That is the signal: the bump updates the probe transcript,
  the fixture and the real assertions in one reviewed change, or is reverted. Renovate stays off the
  pin until the gate has a green cycle.
- **vtsls 0.3.0 disappears or its tarball changes.** The lockfile integrity and `vp install` fail
  loudly; there is no fallback version.
- **Node 26 answers differently from the recorded Node 24.22.1.** The lane fails and the banner names
  the versions; open question 4 decides whether to re-probe or pin Node for the lane.
- **The lane is flaky.** No retries: a timeout or readiness failure is a real failure to diagnose.
