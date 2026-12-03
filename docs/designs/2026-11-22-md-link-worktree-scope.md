# Markdown link scope: the primary checkout, not its worktrees

Status: proposed
Date: 2026-11-22
Author: OpenAI coding agent, for Yotam Elkaslasy

Tracking: [issue #213](https://github.com/yotamelkaslasy/durable-agents/issues).
The issue records the reproduction and the approval gate; this record proposes the scope rule and does
not implement it.

## Overview

`verify-md-links` discovers its sources by walking `docs/`, `.agents/`, `apps/` and `packages/`. The
`.agents/` directory is also the repository's shared host pool: every checkout lives at
`<workspace>/.agents/worktrees/<name>` ([Worktree checkouts](2026-11-17-worktrees.md), Decisions 1
and 3) and the pool is ignored by [`.gitignore`](../../.gitignore). The walk therefore descends into
every other checkout and treats its copied, vendored and historical Markdown as primary prose.

At 2026-11-22 15:59 +02:00, `checkMarkdownLinks()` reported **5,737 checked files and 648 broken
links**: all 648 source paths were under `.agents/worktrees/`, and the **238 primary sources in the
clean design worktree had zero violations**. Fourteen worktree roots supplied them, including a clean
checkout created for this design, which added 81 by itself. The failure is not stale local data; it is any worktree.

This record proposes **Option A**: make `walkMarkdown` refuse to descend into the exact
repository-relative path `.agents/worktrees`. The source list stays `docs/`, `.agents/`, `apps/` and
`packages/`; only the host pool is removed from the walk. Link parsing, target resolution, anchor
checking, the report shape and the exit status stay unchanged, so a link from a primary source into a
worktree target still resolves. A regression fixture will prove that a broken copied link inside a
nested worktree is ignored while a genuinely broken primary link still fails.

This design is `proposed`; no implementation starts before the user's `/egm-review` approves it.

## The Problem

- **The walk has no notion of a primary checkout.** `SOURCE_DIRECTORIES` contains `.agents`
  ([`scripts/verify-md-links.ts:47`](../../scripts/verify-md-links.ts)); `walkMarkdown` recurses into
  every directory whose basename is not in `SKIPPED_DIRECTORIES` (`node_modules`, `build`, `.git`,
  `tmp`) ([`scripts/verify-md-links.ts:51`](../../scripts/verify-md-links.ts)). `.agents/worktrees`
  is not skipped.
- **The frozen exclusions are root-relative.** `FROZEN_SOURCE_PREFIXES` lists `.agents/egm/` and
  `docs/designs/reviews/` ([`scripts/verify-md-links.ts:49`](../../scripts/verify-md-links.ts)) and
  `isFrozenSource` tests a repository-relative path (`:409-411`). A nested copy is
  `.agents/worktrees/<name>/.agents/egm/...` or `.agents/worktrees/<name>/docs/designs/reviews/...`;
  neither starts with the frozen prefix, so the exclusion misses exactly the largest classes.
- **The pool is host state, not authored prose.** The pool decision places every checkout under
  `<workspace>/.agents/worktrees/<name>` and shares it across sessions
  ([Worktree checkouts](2026-11-17-worktrees.md), Decisions 1 and 3); the root `.gitignore` already
  excludes it. The pool is not a documentation tier, and no authored Markdown belongs at its top
  level. It currently also holds a loose `pr-96-body.md` that the walk counts as a source.
- **The cost is large and grows with every worktree.** The current source set is 5,737 files: 5,484
  under the pool and 253 outside it. The outside count is 237 committed files plus this design (238
  in the clean worktree) and 16 untracked `apps/backend/.scratch/` files in this main checkout; the
  untracked files do not affect the pool class. The walk reads and parses all 5,737. The 648
  violations are all missing targets, none a missing anchor, so this is a source-scope defect, not
  an anchor defect.
- **The failure is reproduced by a clean worktree.** A worktree created at the same commit with no
  local edits has its own `.agents/egm/` copy; because the nested path is not frozen, it adds 81
  violations. A future worktree will do the same. Removing existing worktrees would hide the symptom
  until the next one is created.
- **The gate is on the one complete-gate chain.** `pnpm verify` runs `pnpm verify-md-links`
  ([`package.json:33`](../../package.json)); a red Markdown gate makes the complete gate red and
  blocks the claim in [issue #209](https://github.com/yotamelkaslasy/durable-agents/issues).
- **The primary corpus is clean.** The 237 committed primary sources and this design have no
  violations (the main checkout's 253 non-pool sources include 16 untracked `.scratch` files, also
  clean); the gate is reporting other repositories' prose, not a primary documentation defect.

| Measurement (2026-11-22) | Checked | Broken | Broken outside `.agents/worktrees/` |
| --- | --- | --- | --- |
| Issue #213 at filing (10:26 UTC) | 4,523 | 405 | 0 |
| Before this design's worktree (15:54) | 5,333 | 567 | 0 |
| With `wt-design-213` (15:59) | 5,737 | 648 | 0 |
| Non-pool sources in this checkout | 253 | 0 | 0 |

The clean design worktree checks 238 sources (237 committed plus this design); the main checkout's
253 non-pool sources include the 16 untracked `apps/backend/.scratch/` files named above. The
increase from 4,523 to 5,737 is more worktrees, not a new class: 182 violations are in nested
`.agents/egm/` copies, 219 in nested `docs/designs/reviews/` copies and 247 in other copied docs,
across 159 source files. This record's own worktree accounts for 404 of the 5,484 pool sources and
81 of the 648 violations.

## Goals

1. The source walk visits only the primary authored corpus: `docs/`, `apps/`, `packages/`, the three
   explicit source files, and `.agents/` minus `.agents/worktrees/`.
2. Every current `.agents` authored subtree remains a source: `agents/`, `skills/` and `notes/`;
   adding a new authored subtree does not require an edit to the walk.
3. A link from a primary source into any target still resolves, including `.agents/egm/`,
   `docs/designs/reviews/` and a worktree path; a missing target still fails.
4. A regression fixture with a nested worktree containing broken copied links and a genuinely broken
   primary link passes only when the copied links are ignored and the primary link still fails.
5. The report shape, the checked count's meaning, the CLI message and the exit codes are unchanged;
   the checked count is the primary source count.
6. No new dependency, parser, configuration or `.git` metadata probe; no write outside the tests'
   temporary directory.

## Non-Goals

- **Implementation in this change.** This is a documentation record only; no code, test or tooling
  edit is made here.
- **Blanket deletion, worktree removal, or moving/renaming existing worktrees.** The pool is other
  sessions' state; the fix must not touch it.
- **Ignoring all of `.agents`.** The authored `agents/`, `skills/` and `notes/` trees keep being
  checked.
- **Rewriting historical copied content, vendored `.agents/egm/` text, or design review evidence.**
  Their prose stays byte-identical; only their status as a source is decided.
- **A parser, slug, percent-decoding, external-URL, line-range, cache, report or CLI change.**
- **A new dependency, a Markdown parser, or a `.gitignore`/configuration change.** The root ignore
  rule already excludes the pool.
- **A change to the worktree product or the pool location.** This record changes only the gate.

## Open Questions

1. **Does the pool's loose `pr-96-body.md` belong to the checked corpus?** Proposed: no. It is a host
   artifact directly under `.agents/worktrees/`, not a checkout, and the pool is host state. Skipping
   the directory covers it. A rule that checks loose pool files would need a second exception, and
   Option B would not skip this file. The user's approval is the gate.
2. **Should the gate print a skipped-pool count?** Proposed: no. The CLI contract is the checked
   count and the violations; adding a skip line changes the output for no defect, and the interface
   docs name the scope. If the user wants operator visibility, that is a separate, small addition.

## Critical User Journeys (CUJs)

- **CUJ-1 Clean primary checkout.** A contributor with no worktrees runs `pnpm run verify-md-links`.
  The gate checks the primary sources and exits 0.
- **CUJ-2 A worktree is created.** `git worktree add .agents/worktrees/wt-x ...` creates a nested
  checkout. The gate still checks only the primary sources, does not read the 404 new Markdown files,
  and exits 0.
- **CUJ-3 Copied broken links.** The nested worktree contains `.agents/egm/` or
  `docs/designs/reviews/` copies with missing targets. The gate reports none of them.
- **CUJ-4 Genuinely broken primary link.** A primary `docs/...` link names a missing file or anchor.
  The gate reports its file, line and URL and exits 1; this is the acceptance case that must not be
  lost.
- **CUJ-5 A link into worktree evidence.** A primary design links to
  `../.agents/worktrees/wt-x/evidence.md`. The target resolves and the link passes; deleting the
  evidence makes the primary link fail. Target resolution is unchanged.
- **CUJ-6 CI.** `pnpm verify` runs on the primary checkout. The Markdown gate does not scan another
  checkout, so a green complete gate is a claim about the primary corpus, not about every worktree.

## Non-Functional Requirements

- **Determinism.** The skip is a pure repository-relative path comparison; it reads no clock, no git
  metadata and no extra file. Two runs on the same tree see the same sources.
- **Cost.** The walk no longer reads or parses the 5,484 pool sources; the read work falls to the
  primary corpus. The existing per-run read cache is unchanged.
- **Compatibility.** The source list, the parser, the target probes and the report types are
  unchanged for every caller. Only discovery loses the host pool.

## Technical Plan (Architecture)

### The rule

Add one repository-relative path to the walk's exclusions:

```ts
/** Repository-relative host directories that hold other checkouts, never authored sources. */
const SKIPPED_SOURCE_DIRECTORIES = new Set([".agents/worktrees"]);
```

`walkMarkdown` computes the child's repository-relative path and skips the recursion on an exact
match, before any file in that directory is read:

```ts
for (const entry of entries) {
  if (entry.isDirectory()) {
    if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
    const sourcePath = relative(scanRoot, join(directory, entry.name)).replaceAll("\\", "/");
    if (SKIPPED_SOURCE_DIRECTORIES.has(sourcePath)) continue;
    walkMarkdown(join(directory, entry.name), scanRoot, found);
  } else if (entry.isFile() && entry.name.endsWith(".md")) {
    // existing file handling
  }
}
```

The constant is a path, not a basename. `SKIPPED_DIRECTORIES` remains basename-based for the vendor
and build names that may appear anywhere; `docs/worktrees` (if it ever appears) keeps being checked.
The pool is a specific host path, and the exact match is what the pool decision owns.

### The corpus

| Source root | Walked as sources | Why |
| --- | --- | --- |
| `docs/`, `apps/`, `packages/` | yes | Authored product and design prose |
| `.agents/agents/`, `.agents/skills/`, `.agents/notes/` | yes | Authored agent definitions, skills and briefs |
| `.agents/egm/` | no, frozen by prefix | Vendored upstream text; a link into it still resolves |
| `docs/designs/reviews/` | no, frozen by prefix | Review evidence; a link into it still resolves |
| `.agents/worktrees/` | no, skipped by the new path | Host pool of other checkouts; links into a target still resolve |

The `SOURCE_DIRECTORIES` and `SOURCE_FILES` constants do not change. The only new exclusion is the
host pool, and it is applied after the existing `SKIPPED_DIRECTORIES` check.

### What does not change

- `findViolations` resolves a destination against the source file's own directory and probes the
  target; it never consults the source list (`scripts/verify-md-links.ts:460-486`). A primary link
  into `.agents/worktrees/wt-x/evidence.md` is still a target, still checked by `exists`.
- `markdownLinkSourcePaths` keeps its signature and its sort; `checkMarkdownLinks` keeps its
  `(scanRoot, sourcePaths?)` contract and `MarkdownLinkReport` shape (`:438-504`).
- `FROZEN_SOURCE_PREFIXES` and `isFrozenSource` stay as they are. The fix does not widen them to
  nested paths; it removes the nested tree before the file filter sees it.
- The CLI still prints the same "file(s) checked" line and the same violation lines, and still exits
  0 or 1 (`:506-525`).
- The public checker can still be called with an explicit source list that names a pool file; that is
  a caller's deliberate choice, not discovery. The CLI passes no explicit list.

### Why the walk, not the file filter

Adding the pool to a file-level exclusion would still read 5,484 files, still treat their source
paths as primary, and still pay the parse cost. The defect is that the walk descends into another
checkout; the fix belongs at the descent. A file-level filter would also need a rule for the loose
`pr-96-body.md`; the directory skip removes the whole host pool in one comparison.

### Ownership

- [`scripts/verify-md-links.ts`](../../scripts/verify-md-links.ts) owns the source walk and the new
  constant.
- [`scripts/verify-md-links.test.ts`](../../scripts/verify-md-links.test.ts) owns the regression.
- [`scripts/README.md`](../../scripts/README.md) is the interface statement; its `verify-md-links`
  entry and its "never scans" invariant must name the pool.
- The module's own doc block describes the source set and the directory skips; it is updated with the
  code.
- `docs/AGENTS.md` only names the gate commands; it does not enumerate the walk, so it does not
  change.

## Alternatives Considered

| Option | Cut | Preserves current `.agents` docs | Preserves links into targets | Main weakness |
| --- | --- | --- | --- | --- |
| **A. Skip the exact `.agents/worktrees` path** | Directory walk | Yes, all of `.agents` except the pool | Yes, resolution untouched | The constant must move with the pool |
| **B. Stop at a nested checkout (a `.git` entry)** | Directory walk | Yes | Yes | A pool without a loose-file rule still scans `pr-96-body.md`; a `.git`-less export is scanned; a `.git` probe per directory |
| **C. Restrict the walk to explicit primary prefixes** | Source list | Only the listed subtrees | Yes | A new `.agents` authored directory is silently un-gated; the list needs maintenance |
| **D. Do nothing; record the baseline** | None | Yes | Yes | 648 false failures, 81 per clean worktree; the complete gate stays red |
| **E. Widen the frozen prefixes to nested paths** | File filter | Yes | Yes | 5,484 files still read; 247 non-frozen copies remain; the nested-prefix rule is harder to state |

**Recommendation: A.** It is the narrowest rule that matches the host pool. `.agents` stays a walked
root, so the current `agents/`, `skills/` and `notes/` docs keep being checked without an allow-list;
the only removed tree is the one the worktree decision calls a shared pool. `findViolations` is not
touched, so links into `.agents/egm/`, `docs/designs/reviews/` and worktree targets keep resolving.
The rule is deterministic, needs no `.git` probe, and also removes the pool's loose scratch files.
If the pool ever moves, the gate turns red loudly (the new path is a source again) and the constant
and its test move together; that is the intended failure mode.

**B** also preserves `.agents` docs and targets, but it is a broader source rule with a narrower
effect: the pool's loose file is still scanned, a checkout copied without `.git` is still scanned,
and every directory pays a metadata probe. **C** is the strongest "only primary" statement, but it
replaces discovery with an inventory: `.agents` currently has three authored subtrees, and any new
one would be un-gated until someone remembers to add it. That is a worse maintenance contract for a
fix this small.

## Detailed Implementation Plan

1. **`scripts/verify-md-links.ts`.** Add `SKIPPED_SOURCE_DIRECTORIES = new Set([".agents/worktrees"])`
   beside `SKIPPED_DIRECTORIES`. In `walkMarkdown`, compute the child path and skip an exact match
   before recursing. Update the module doc block's source paragraph: sources are the primary tree, and
   the walk skips `node_modules`, `build`, `.git`, `tmp` and `.agents/worktrees`. No other function
   changes.
2. **`scripts/verify-md-links.test.ts`.** In the "Markdown link corpus" describe, extend the existing
   "walks the authored tree" fixture with `.agents/worktrees/wt-1/.git` (a file), a broken copied
   file under `.agents/worktrees/wt-1/docs/`, and the loose `.agents/worktrees/pr-96-body.md`; assert
   the source list excludes all three and still includes `.agents/agents/...`, `.agents/skills/...`
   and `.agents/notes/...`. Add a discovery-level regression: seed a nested
   `.agents/worktrees/wt-1/docs/page.md` with `[broken](./missing.md)` and a primary
   `docs/page.md` with `[broken](./missing.md)`; `checkMarkdownLinks(temp)` must return exactly the
   primary violation. Add a target test: a primary `docs/evidence.md` linking to
   `../.agents/worktrees/wt-1/evidence.md` must pass while the target exists, and the existing
   helper `violations([...])` can pin the same result.
3. **`scripts/README.md`.** Update the `verify-md-links` entry (`:23`) and the "never scans"
   invariant (`:39`) to say the sources are the primary tree and that `.agents/worktrees` is skipped,
   not frozen. Keep the existing `verify-md-links.ts` line references current.
4. **This record's sitemap.** Add the design and run
   `pnpm run update-design-sitemap`; the generated `docs/designs/SITEMAP.md` is the row for this
   file. No `docs/README.md` entry: the docs index excludes the `designs/` tier
   ([`docs/README.md`](../README.md) and `verify-docs-index.ts:21-31`).
5. **Nothing else.** No `package.json`, `.gitignore`, `docs/AGENTS.md`, configuration or dependency
   change. The implementation commit is the three files above; this design PR is the record plus the
   generated sitemap.

## Verification Plan

- **Recorded baseline (pre-fix, do not claim it fixed here).** At 2026-11-22 15:59 +02:00,
  `node scripts/verify-md-links.ts` exited 1 with 648 violation lines; `checkMarkdownLinks()`
  reported 5,737 checked and 648 broken, every source path under `.agents/worktrees/`. Before this
  design's worktree the same measurement was 567 on 5,333; the issue at filing recorded 405 on
  4,523. The 237 committed primary sources (plus this design in the worktree) had no violation.
  `git diff --check` is clean. This is exactly issue #213.
- **Owning suite after the fix.** `vpx --test scripts/verify-md-links.test.ts` passes. The new test
  must fail if the worktree skip is removed, and must fail if the primary broken link is not
  reported. The existing corpus tests (frozen EGM, review evidence, the vendor directories) stay
  unchanged and keep passing.
- **Gate after the fix.** `pnpm run verify-md-links` on the primary checkout exits 0 with roughly the
  237 committed primary sources (238 in the design worktree with this design; 253 in this checkout
  with its untracked `.scratch` files); the pool is not read. `pnpm run verify-designs` and
  `pnpm run verify-docs-index` pass; `git diff --check` is clean. Run `pnpm verify` once and record
  every result, including any unrelated failure; the Markdown fix must not be reported as the
  complete gate's only claim.
- **This docs record.** From the design worktree: `pnpm run verify-designs`, `pnpm run
  verify-docs-index`, `pnpm run verify-md-links` and `git diff --check`. The main checkout's
  `pnpm run verify-md-links` remains red at the recorded baseline until the fix; the design PR does
  not claim otherwise.
- **Acceptance.** The regression fixture has a nested worktree with broken copied links and a
  genuinely broken primary link. The gate ignores the former and fails on the latter. The owning
  verifier test and the complete gate are the evidence; the pre-fix baseline is recorded, not
  erased.

## Risks and Mitigations

- **The skip hides a real primary link.** The only skipped path is the host pool; every primary
  source and every target remains. The new test has a genuinely broken primary link and asserts the
  exact violation, so removing the check fails the suite.
- **The pool moves and the constant goes stale.** A move makes the new pool a source again, so the
  gate turns red loudly rather than silently ignoring it. The test names the path; the worktree
  decision owns the destination; update both together.
- **A future authored file under `.agents/worktrees` is unchecked.** The pool is host state, ignored
  at the root, and not a documentation tier; authored docs belong in `.agents/skills` or
  `.agents/notes`. No current authored file lives there. The design records this as a non-goal, not
  an accident.
- **The checked count drops and looks like lost coverage.** The report's count becomes the primary
  corpus, and `scripts/README.md` states the scope. The test asserts the primary source still
  reports its violation; the count is not a coverage measure.
- **Option B or C is preferred later.** The record names the difference: B still scans loose pool
  files and needs `.git`; C needs an allow-list. If the user prefers one, only the walker rule and
  the test change; the target-resolution guarantee is the same.
- **The docs-only record drifts from the implementation.** The implementation plan names every file
  and the exact test cases; the verification plan separates the pre-fix baseline from the post-fix
  expectation. The design does not claim a green complete gate before the fix runs.
