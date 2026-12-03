# Consolidated review — selective Superpowers coding profile, cycle 01

Target: `docs/designs/2026-11-17-superpowers-coding-profile.md` (653 lines, SHA-256
`63e7fcec52f177cd2e169a6dd3bf886f1331741824221db6da8720ea4ec73c86`, untracked at HEAD `bacf4eb`).
Preset: `uninterrupted` (the design-record gate); five stages; ten reviewer dispatches; all ten settled
with reports. No reviewer was retried, interrupted or recorded `not run`. One reviewer reported a
partial-read limitation (stage 9 implementation-readiness) and one reported a grep limitation (stage 7
design); both are recorded in the intake.

## Verdict

**Do not mark the design approved as written.** The host-mapping half is specific: the five disciplines,
the fresh implementer, the read-only definition child, the native worktree tool and the EGM boundary are
all recognisable and mostly grounded in the host. The design fails on four things a reviewer cannot wave
through:

1. **The scope decision it depends on is not recorded.** The Overview says repository-local versus
   product delivery is still open; Open Questions says nothing blocks and that the decision is "recorded
   in this draft"; no such record exists. A gate cannot approve a plan whose scope is still the author's
   private choice.
2. **The vendoring machinery rebuilds a pattern the repository already owns.** The design adds a
   generator, two manifests, an updater and a second gate to reproduce what `scripts/egm/` already does,
   while the host's own relative `resourceBase` resolution removes the need for most of it.
3. **The implementation plan is not executable as written.** Two machine-read JSON files have no schema,
   the renderer and updater have no signatures or CLI contract, the new tooling has no test file, the
   new `scripts/superpowers/` tree trips `knip`, the gate insertion point is wrong, and the exact
   `AGENTS.md`/roadmap/README/architecture text is absent.
4. **Several controls the record calls enforced are prompt-level.** Child commit authority, the
   `.scratch` review package, the no-delegation rule and part of the destructive-TDD protection have no
   host owner; the Authority section reads as if they do.

One reviewer claim is **rejected on host-source evidence**: stage 7 `egm-design` Blocker 1 and stage 7
`egm-style` Blocker 1 assert that a definition child with no `tool-policy` keeps `bash`, `write`, `edit`
and the other composed tools. `packages/host-tools/src/subagent.ts:275` starts such a child under
`READ_ONLY_TOOL_POLICY`, and `packages/host-tools/src/index.ts:399–410,1059–1077` computes that arm as
the complement of `READ_ONLY_CHILD_TOOL_NAMES` over the whole composed surface. The design's four-tool
claim is correct. The reviewers' narrower point survives: the four tools read any path inside the
session sandbox, so the record must not claim the reviewer sees only the paths the parent names.

The design is one review cycle old. Repository rules do not permit a second cycle unless the user directs
one. The resolution record disposes every item below for author revision before approval.

## Blockers

### CP-1 — The delivery/activation decision is claimed as recorded, and the document contradicts itself
**Evidence:** stage 5 zoom-out 13; stage 6 6; stage 7 design 2; stage 8 Z8; stage 9 readiness 4 (roadmap
part) and 16.
L25–26 says "Product-wide delivery versus a repository-local pilot remains an open decision; the Technical
Plan depends on it." L91–96 says "None that block the architecture" and that the delivery and activation
decisions "are recorded in this draft". The alternatives record "Deferred by the author" and "Rejected by
the author" — a maintainer's selection, not the user's answer. `AGENTS.md` makes the user the sole
decision-maker for product scope and requires the answer in the owning design. The status is `draft`, but
the record carries a 31-item plan and 14 acceptance rows as if it were executable.
**Change:** add an explicit Decisions section naming each question, the answer, the decision-maker and the
date; delete the L25–26 contradiction; or keep the design out of approval until the user answers. Record
the roadmap id, section and status as part of the same decision, not as an implementation-time choice.

### CP-2 — The generator, copied references and two manifests rebuild the EGM pattern for no root-problem gain
**Evidence:** stage 5 zoom-out 1; stage 8 Z1; stage 9 readiness 1, 2, 15; stage 9 codebase 3.
The host already resolves relative skill resources against the skill base directory
(`packages/host-skills/src/render.ts`), and the existing project skills use that. A hand-written
adapter per skill can point at the inert vendor tree; the copied `references/` files, the byte-exact
render, the idempotence scenario and `render.ts` exist only to serve the generator. `UPSTREAM.json` and
`profile.json` record the same commit/path/hash facts. `scripts/egm/` already owns the vendored-tree +
hash-manifest + updater + gate shape, so this creates a second owner for one class of fact.
**Change:** pick one of two defensible shapes. (a) Five hand-written adapter `SKILL.md` files over the
inert vendor tree, one hash manifest, one updater, one check step. (b) Keep the generator, but justify
each added mechanism against a named failure it prevents, and specify its schemas, signatures and tests
(CP-4). Do not keep two manifests.

### CP-3 — Implementer and reviewer authority is prompt-level where the record says it is enforced
**Evidence:** stage 5 zoom-out 5; stage 8 Z2; stage 7 design 8; stage 9 readiness 11.
Child commit authority (item 7), the `.scratch` review package, the two prompt templates and the
no-subagent rule have no host owner. The record rejects prompt-enforced read-only (L46–49) and then
accepts prompt-enforced non-destruction, commit scoping and non-delegation for the writer. The Authority
section reads as a contract but states no enforcement. The reviewer's path scope is also overstated
(CP-7).
**Change:** remove child commit authority (the parent commits and verifies) and, preferably, the package
file (the parent's diff read, the child's closing message and the command output already live in the
committed log). If a package stays, give its retention, its staleness identity and its write-failure
outcome. Put the bounded brief in the adapter the implementer loads, not in a third prompt file. State in
Authority that worker non-delegation is prompt-level and the host does not withhold `subagent` from an
inheriting child.

### CP-4 — The plan has no data model, no renderer signature, no updater contract and no tests
**Evidence:** stage 9 readiness 1, 2, 7, 11, 12; stage 9 codebase 4, 5, 6; stage 9 style 1.
`UPSTREAM.json` and `profile.json` are prose field lists with no key names, types, path base or example
row; "excluded paths" is undefined. `render.ts` names no function or return value, so the byte-exact gate
encodes whatever trailing-newline and frontmatter-strip rule the implementer invents. `update-profile.ts`
has no fetch mechanism, CLI grammar, failure exit or partial-write rule, and "refuse a hash mismatch" is
undefined because the updater computes the hash it would compare. `verify-profile.ts` lists checks but no
exit contract, no expected-inventory representation and no test file. The reviewer definition has no
`description`, body headings or output format.
**Change:** add a data-model subsection with field names, types and one example row per JSON file; the
renderer's exported signatures and the exact frontmatter/blank-line/comment rules; the updater's CLI,
source URL template and refusal table; the verifier's check list, exit codes and `knip` entry or importer;
and a test file with the cases (missing manifest, hash mismatch, hand edit, missing reference, excluded
name, reviewer with `tool-policy`, missing `AGENTS.md` section, passing baseline).

### CP-5 — The deterministic gate sequence cannot pass as written
**Evidence:** stage 9 codebase 1, 2, 3; stage 9 readiness 6, 9, 10; stage 9 style 1.
The new `scripts/superpowers/*.ts` tree is outside `knip.json`'s `entry: ["scripts/*.ts"]`, and
`exports: "error"` will fail the gate unless an entry or importer exists. The plan inserts
`verify-superpowers` "after `verify-egm`" but both `README.md` chain copies (L15, L47) and the package
chain list a different order, and item 28 does not name L47. Item 31 regenerates the sitemap while another
session's design is in the tree; a whole-tree regeneration is not a per-design edit. Step 1 runs "the
verifier's inventory checks" before item 19 creates the verifier.
**Change:** give the literal `verify` value and every README copy; add the new scripts to `knip.json` or
name the importer; state the sitemap base and run the regeneration at commit time from the whole tree;
move the first verifier run after its creation; decide whether the sitemap step belongs to this plan or
the approval commit.

### CP-6 — The exact activation and documentation edits are absent
**Evidence:** stage 9 readiness 4, 5, 12; stage 9 codebase 10, 11; stage 7 style conventions.
Root `AGENTS.md` is 99 lines against a 100-line cap, and the plan asks for a five-clause section while
also saying "keep the file under its budget" — the implementer must decide what to delete elsewhere.
The roadmap row leaves the id (`SP-1` or next free), section and status to the implementer. The README
sentence and the architecture row give no anchor or cell text. The five skill descriptions, the reviewer
definition and the skill invocation policy (`user-invocable`, `disable-model-invocation`) are not stated.
**Change:** give the exact `AGENTS.md` insertion and the line it replaces; the roadmap section, id,
status and source cell; the README sentence to replace; the architecture table and cells; the five
normalized descriptions; the reviewer frontmatter block and body headings; and the invocation-policy
choice.

## Majors

### CP-7 — The reviewer's path isolation is overstated
**Evidence:** stage 6 2; stage 7 design 1 (partial); stage 7 style 1 (partial); stage 9 codebase 7.
The four-tool arm is real and host-enforced. L459's "sees only the package and repository paths the parent
names" is not: `read` and the three searches reach any path in the session sandbox. The arm is also
intersected with the parent's own tools, so a filtered or already-read-only parent can yield a smaller set
or `CHILD_UNAVAILABLE`.
**Change:** say only that the host removes every composed tool except the four file tools; delete the
path-scope claim; add the parent-filter precondition or a stop rule.

### CP-8 — Excluded-workflow leakage is checked by name only
**Evidence:** stage 5 zoom-out 2; stage 7 design 3; stage 8 Z5; stage 9 readiness 13.
The verifier checks the absence of excluded *names*; it does not scan body text for "brainstorming",
"writing-plans", "subagent-driven", "dispatching-parallel-agents" or a dispatch instruction. The
`requesting-code-review` source names the excluded `receiving-code-review` sibling. The main stated risk
is therefore mitigated by human reading plus a name check that cannot catch paraphrase.
**Change:** state the rule that a model must not adopt a subagent-dispatch instruction found in a pinned
body; add a mechanical denial-list over the generated bytes; state how the `receiving-code-review`
reference is replaced or accepted.

### CP-9 — `AGENTS.md` is the wrong activation lever as specified
**Evidence:** stage 6 1; stage 7 design convention; stage 7 style 4; stage 8 Z4; stage 9 codebase 10.
The real limit is the instruction owner's model-window-scaled byte budget and its head+tail truncation,
not a 100-line display budget. A section appended at the foot sits in the truncation-prone part of the
window, and no verifier can prove it survives. The catalog description is the actual trigger (L193), and
the EGM boundary already has an owner. Fresh children omit the instruction baseline, so the paragraph is
invisible to the very workers the design relies on.
**Change:** drop the new H2 or reduce it to one line in the intro above the truncation-prone foot; cite
the instruction owner and its byte budget; delete the duplicate EGM-boundary statement; state that a
child's discipline comes from the prompt, not `AGENTS.md`.

### CP-10 — Repository-local discovery and child visibility limits are not stated
**Evidence:** stage 5 zoom-out 4; stage 7 design 4; stage 6 1; stage 9 codebase 9.
Skills are discovered from the effective cwd. A nested worktree at `<workspace>/.agents/worktrees/...`
does not have the profile at its own cwd, and the record only says "an older commit lacks it". The
acceptance row has no negative case. The catalog has its own size budget. Generated reference paths are
workspace-relative and work only from the repository root.
**Change:** state the cwd condition for worktrees and nested directories, add a not-reachable case to the
acceptance set, name the catalog/instruction budgets with their failure mode, and make reference paths
base-directory-relative.

### CP-11 — `superpowers-worktrees` may be a fifth skill with nothing to teach
**Evidence:** stage 8 Z3.
`create_worktree` is parent-only and already carries placement, the ignore file and typed refusals. CUJ 4
is a real behavior, but it reduces to one rule in the implementer brief. The skill adds a catalog entry,
an adapter, and two acceptance rows that test the native tool.
**Change:** either drop the skill and keep the CUJ plus one brief rule, or name the decision the skill
makes that the tool and the design record do not.

### CP-12 — The acceptance protocol is over-broad, partly non-executable, and duplicates existing gates
**Evidence:** stage 5 zoom-out 7; stage 8 Z5; stage 9 readiness 8; stage 9 style 3, 5, 6; stage 9 codebase 12.
Fourteen manual scenarios include rows already owned by `verify-egm`, `create_worktree` tests and
`host-session` behavior; "the report is actionable" has no pass condition; the dirty-checkout fixture,
the idempotence commit and the disable scenario are unspecified (the last asks the implementer to edit the
verifier during a run); cost is recorded in the NFR, the commit message and the session log.
**Change:** keep the behavior scenarios that only this profile can exercise (feature, bug, completion
claim, bounded delegation, ambiguity, excluded route), pin the fixtures and the upstream commit, make each
criterion countable, move the disable/rollback check into a scripted test or out of the run, and record
cost once.

### CP-13 — Rollback and disable are different states with no defined commits
**Evidence:** stage 7 design 6; stage 6 10; stage 9 codebase 12; stage 8 Z5.
Reverting an update commit is not the same as disabling the profile; the `AGENTS.md` section and skill
directories belong to the original landed commit. "A partial disable updates the verifier's expected
inventory" implies an undefined second edit. The "reversible disable path" goal is therefore a sequence
of manual edits, not one operation.
**Change:** define update rollback (revert the updater commit) and profile disable (one commit that
removes the activation text and skill directories or flips a documented `disabled` field), and state what
the gate checks in each state.

### CP-14 — Facts are duplicated across sections, against the one-owner rule
**Evidence:** stage 7 structural 4; stage 7 style 4; stage 6 10, 11; stage 5 zoom-out 7.
"EGM is unchanged" appears about eight times; rollback appears twice nearly verbatim; the
older-commit/worktree condition three times; the cost rule three times; the adapter format and the
verifier checklist both describe the generated contract.
**Change:** one owner per fact: rollback in the update section, compatibility in the NFR, cost in the
verification plan, the generated contract in the adapter-format section. Other sections link.

### CP-15 — The record has no links and several unbacked claims
**Evidence:** stage 7 structural 1, 2; stage 6 7; stage 7 style 8, 9; stage 7 design 12; stage 7 style 2.
"The brief", "the approved worktree design", "the upstream porting manual", "the upstream acceptance
test", the 9.6/9.5 KB sizes and "the only cross-references" have no path or pinned source. The
Alternatives Rule also says not to attribute a rejection to a maintainer without linking the artifact;
ten alternatives say "Rejected by the author".
**Change:** add resolvable links or paths for each owning document, cite the pinned upstream commit and
file for upstream claims, derive the byte sizes from the manifest, and either drop "by the author" or
link the review/approval record that carries the decision.

### CP-16 — The destructive upstream TDD wording is patched after the body
**Evidence:** stage 5 zoom-out 5; stage 8 Z2.
The adapter's `## Boundaries` section comes after the pinned body, so the model reads the delete-and-restart
instruction first and the local override second. The protection is a prompt, which the record elsewhere
treats as insufficient for read-only.
**Change:** put the local override before the pinned body, or drop the vendored body for the conflicting
skill; state that the protection is prompt-level and the parent checks the diff.

### CP-17 — Limits are recorded but not stated as limits
**Evidence:** stage 7 design 7; stage 8 Z5; stage 7 style 9, 10.
The NFR records token cost but names no ceiling, no security limit of the host composition and no
integration limit. The standard asks for scalability and security implications.
**Change:** state the cost, security and integration limits with their failure modes; if a cost ceiling is
wanted, make it a recorded residual with a trigger, not a gate on pinned upstream bytes.

### CP-18 — The review package has no retention or supersession rule
**Evidence:** stage 6 8; stage 7 design 9; stage 9 readiness 8.
`.scratch/` is gitignored (verified at `/.gitignore:42`), so no `.gitignore` change is needed. Undefined:
who may delete it, whether it must survive the session, and how a re-package supersedes the previous
identity. If the package is removed (CP-3), this item disappears.
**Change:** if the package stays, state its retention, deletion owner and supersession line; otherwise
remove it with CP-3.

### CP-19 — The Alternatives section does not satisfy its own attribution rule
**Evidence:** stage 7 structural 1.
Ten alternatives lead with "Rejected by the author (date)" or "Deferred by the author". The
feature-spec standard forbids attributing a rejection to a maintainer without a linked issue, discussion
or PR. The concrete trade-offs are already present, so the attribution sentence is the only defect.
**Change:** drop "by the author" and keep the trade-off, or link the review/approval record that carries
the decision.

### CP-20 — Comprehension gaps: no owner paths, catalog contract, dirty-tree definition or adapter block model
**Evidence:** stage 6 3, 4, 5, 8, 9, 11, 12.
The existing-system paragraph names five owners with no package or file path. The catalog's composition,
restoration and load-before-acting text are unstated. "Dirty-tree capture" is undefined. The adapter
format does not say whether one file or two supply the mapping and boundaries, or how references are
listed. Trigger text lives in the catalog, the `AGENTS.md` paragraph and each skill description.
**Change:** name the owner package or file for each existing surface, state the catalog contract and
lifecycle owner, define the dirty-tree identity, and give the adapter's exact block structure and
generated-versus-hand-written parts.

## Nits

### CP-21 — Structural nits
NFR placement mid-sequence; eleven H3 alternatives that could be one table; CUJ delimiter differs from a
sibling record; placeholder angle brackets in the adapter fence; Open Questions reads as an argument
rather than a verdict; `Layers and owners` cells carry three facts; `Acceptance protocol` repeats its
preamble. (Stage 7 structural 3, 5, 6, 7, 8, 9.)

### CP-22 — Style nits
"the main capability the repository-local choice buys", "a clean fast-forward", "unsafe execution",
"actually followed", "pinned source inert", "This design adds" (voice), "the offline profile gate passes"
(name it), "the acceptance notes state that" (name the document), the "about 9.6/9.5 KB" figures, and the
repeated no-change narration. (Stage 7 style 3, 5, 6, 7, 9, 10, 11; stage 9 style 10, 11.)

### CP-23 — Vendored reference scripts have no named consumer
`find-polluter.sh` and `condition-based-waiting-example.ts` are vendored but no scenario reads them; the
sandbox bounds execution, which is not a statement about the content. Either name the one reference that
reads them or leave them out. (Stage 5 zoom-out 8.)

### CP-24 — Process bookkeeping inside the design
The `SP-1` label with a "next free id" fallback, the sitemap step, the commit-message cost report and
"the implementation may squash them" name no deciding party. (Stage 5 zoom-out 11, 12; stage 8 Z7; stage 9
readiness 9, 14, 16; stage 9 style 9.)

### CP-25 — The `AGENTS.md` section is described at an altitude the file does not use
`architecture.md` owner rows are prose entries; the plan describes the row in a terse rule form no reader
will reproduce. (Stage 9 style 11; stage 9 readiness 5; stage 9 codebase 11.)

## Traceability matrix

| Consolidated item | Raw findings |
| --- | --- |
| CP-1 | S5-Z13; S6-6; S7-D2; S8-Z8; S9-R4 (roadmap); S9-R16 |
| CP-2 | S5-Z1; S8-Z1; S9-R1, R2, R12, R15; S9-K3 |
| CP-3 | S5-Z5; S7-D8; S8-Z2; S9-R11 |
| CP-4 | S9-R1, R2, R3, R7, R11, R12; S9-K4, K5, K6; S9-S1 |
| CP-5 | S9-K1, K2, K3; S9-R6, R9, R10; S9-S1 |
| CP-6 | S9-R4, R5, R12; S9-K4, K8, K10, K11; S7-Sty conv |
| CP-7 | S6-2; S7-D1 (partial); S7-Y1 (partial); S9-K7 |
| CP-8 | S5-Z2; S7-D3; S8-Z5; S9-R13 |
| CP-9 | S6-1; S7-D4; S7-Y4; S8-Z4; S9-K10 |
| CP-10 | S5-Z4; S7-D4; S6-1; S9-K9 |
| CP-11 | S8-Z3 |
| CP-12 | S5-Z7; S8-Z5; S9-R8; S9-S3, S5, S6; S9-K12 |
| CP-13 | S7-D6; S6-10; S9-K12; S8-Z5 |
| CP-14 | S7-T4; S7-Y4; S6-10, 11; S5-Z7 |
| CP-15 | S7-T1, T2; S6-7; S7-Y8, Y9; S7-D12; S7-Y2 |
| CP-16 | S5-Z5; S8-Z2 |
| CP-17 | S7-D7; S8-Z5; S7-Y9, Y10 |
| CP-18 | S6-8; S7-D9; S9-R8 |
| CP-19 | S7-T1 |
| CP-20 | S6-3, 4, 5, 8, 9, 11, 12 |
| CP-21 | S7-T3, T5, T6, T7, T8, T9 |
| CP-22 | S7-Y3, Y5, Y6, Y7, Y9, Y10, Y11; S9-S10, S11 |
| CP-23 | S5-Z8 |
| CP-24 | S5-Z11, Z12; S8-Z7; S9-R9, R14, R16; S9-S9 |
| CP-25 | S9-S11; S9-R5; S9-K11 |

Raw-finding prefixes: `S5-Z` = stage 5 `egm-zoom-out`; `S6` = stage 6 `egm-comprehension`; `S7-D` =
stage 7 `egm-design`; `S7-T` = stage 7 `egm-structural`; `S7-Y` = stage 7 `egm-style`; `S8-Z` = stage 8
`egm-zoom-out`; `S9-R` = stage 9 `egm-implementation-readiness`; `S9-K` = stage 9 `egm-codebase-details`;
`S9-S` = stage 9 `egm-style`.

## Reviewer claim rejected on host evidence

Stage 7 `egm-design` finding 1 and stage 7 `egm-style` finding 1 are rejected as a Blocker: a
definition child with no `tool-policy` does not keep `bash`, `write`, `edit`, `codemode` or the other
composed tools. `packages/host-tools/src/subagent.ts:275` passes
`toolPolicy: definition.toolPolicy ?? "read-only"`, and `packages/host-tools/src/index.ts:399–410,
1059–1077` builds `childToolPolicies.readOnly` as every composed tool outside
`READ_ONLY_CHILD_TOOL_NAMES` (`read`, `list_files`, `glob_files`, `grep_files`), including Code Mode and
extension tools. The reviewers read `childExcludedTools`, which is the set removed from every child
regardless of arm, and mistook it for the definition arm. `.agents/egm/ADAPTER.md` states the correct
rule in "Flat swarm" and "Reviewer behavior".

The surviving, non-blocking part is CP-7: the four tools can read any path in the session sandbox, so
L459's "sees only the package and repository paths the parent names" must be removed, and the parent's
own tool filter can shrink the arm.
