# Consolidated review — cycle 02

Target: `docs/designs/2026-11-17-worktrees-attachments-open-in.md`
Reviewed revision: 400 lines, SHA-256 `a0229ee78a9094f25a33f3ac0dc4af942e64f425c0563c0bcbe30094fead47e7`
(`Status: proposed`, no `Reviewed:` line).
Preset: `uninterrupted` (consolidated). Ten reviewers across stages 5–9, direct definition
dispatch, flat swarms.

**Verdict: not approvable as written.** The design's decision layer is meaningfully stronger than
cycle 01's draft: placement, pin semantics, transcript reference, retention trigger, transport and
pin bound are all recorded with alternatives, and the code it names mostly exists. What remains is
not spelling. Four clusters block approval:

1. **The reference set the whole store depends on is undefined** (the loaded transcript window
   versus the full journal; what "live" means; whether archive is a deletion; whether a fork's
   inherited prefix is a copy or a reference). The pin/commit/sweep race and the archive trigger make
   this a correctness issue, not a documentation one.
2. **The two new external contracts have no fixed shape**: `openDeliveredFile`'s result/error arms
   and the opener port; `createGitWorktree`/`createWorktree`'s result, error table, cancellation and
   notice. The plan cannot be implemented without inventing them.
3. **The bundle has no proof and no cut point.** No CUJ exercises worktree → present → delete →
   Open In; the plan cannot stop between steps; the split is rejected only by "the user kept them
   together". The user's answer stands, but the record must show what the bundle buys and where a
   partial ship is acceptable.
4. **The detailed plan is a checklist without a file boundary, phases or test-file identities.**
   Half its anchors are stale (`test-harness.ts:189` → 194; `attachments.ts:39` → 52), one named test
   file does not exist, and the `writeWorkingDirectory` claim is false (it commits the document but
   emits no change notice).

Cycle 01's blockers are partly repaired and partly carried forward: the transcript reference is now
the rule, the worktree is nested, the transport is a Session method, and the pin bound is named. The
store still has no retention owner; the reference set is still undefined; the detailed plan is still
not implementable; the bundle is still unproven; and the pin bound is still a borrowed constant.

## 🔴 Blockers

### CR2-01 — The bundle has no end-to-end acceptance and no cut point

Evidence: ZO-1, ZO-2, IC-8, D7, S8-2, IR-6, CD-2, CD-3.

Decision 8 keeps three pieces together because the user asked for them together. The CUJs are all
single-piece: CUJ 1 has no pin, CUJ 2 no worktree, CUJ 3 neither Open In nor a worktree. Nothing
proves the bundle, and the plan sequences git → tool → store → present → retention → open-in → docs
with no step after which the tree is useful on its own. A maintainer reading the record cannot tell
what a partial ship is, and a reviewer cannot test the bundle's justification.

Required change: add one end-to-end CUJ (create a worktree, write and `present` a file from it, delete
the workspace copy, Open In the pinned file) and a cut point (for example: worktree tool + Open In
against the current workspace path ships first; the store and retention follow). If the user directs
a split, that is a new design naming this one, not a paragraph here.

### CR2-02 — The reference set is undefined: window or journal, what is "live", what a fork inherits

Evidence: D1, C-4, S3, IC-7, IR-2, IR-11.

Decision 3 says the reference is the committed `present` tool-result details; the Retention paragraph
narrows it to "every live session's transcript"; CUJ 6 says "the child's inherited prefix"; Open In
check and sweep are both defined over "the session's committed declarations". The repository has a
bounded view window (`docs/architecture.md:79`, `HISTORY_TURN_LIMIT` 100 turns) and
`presentedFilesOf` projects `TurnView.delivered` from it. The design never says which read is the
fact. Consequences: a turn outside the loaded window would return `OPEN_IN_NOT_AVAILABLE` for a card
the user can reach through `loadEarlier`, or a sweep would delete bytes that page re-renders; the
full-journal reading needs a bounded per-session read the design does not name. Archive, refused
journals, deleted lineages and a fork boundary inside a turn are all unstated. The sweep and Open In
are described as two independent readers.

Required change: name one host read for "this session's declared digests" (the same read for Open In
and the sweep), state its source and bound, define "live", and state the deleted-lineage order and
the fork rule (copied prefix entry versus reference). Add a CUJ for an out-of-window delivered file.

### CR2-03 — Archive is not a deletion path; sweeping on archive destroys unopened deliveries

Evidence: IC-2, D5, S8-6, IR-14, F10.

Decision 4 sweeps on delete **or archive**; the Retention paragraph says "live" sessions; CUJ 2 says
the object survives until deletion. `archiveSession` (`apps/backend/src/wire/workspace.ts:481`) only
adds the id to the archived set and `unarchiveSession` reverses it; it is not deletion. If archived
sessions are not "live", archiving deletes bytes a card still names and unarchive produces a card
whose Open In fails; if they are live, an archive sweep is pure cost. `deleteSession` deletes a whole
lineage, so the reachable set must be computed after the purge.

Required change: make retention delete-triggered only and say archive keeps references, or define a
mark/quarantine rule with a retention window and the unarchive re-adoption path. Make Decision 4 and
CUJ 2 state the same rule.

### CR2-04 — `put` and the commit do not serialize against the sweep; partial puts are undefined

Evidence: D6, C-4, IR-2, IC-2, S8-5.

The design claims "a sweep and a `present` commit serialize on the session store's write lock, so a
sweep cannot interleave between a `put` and its commit." The `put` happens before the commit and does
not hold that lock, so a sweep between `put` and commit sees no declaration and can delete the object.
The crash orphan and the sweep race are the same scenario. The design also leaves the partial-`put`
outcome undefined: `PRESENT_PIN_FAILED` refuses the whole call, but earlier objects remain and only
"the next sweep" removes them; whether the declaration can name absent bytes in that window is
unclear.

Required change: name the lock and its scope, state that the uncommitted object is the sweep's to
delete only under that lock, or move `put` inside the locked section and verify the object at commit.
State the partial-`put` rule and the exact `PRESENT_PIN_FAILED` details.

### CR2-05 — A second durable store and a second retention controller with no owner or order

Evidence: ZO-2, S8-1, D9, IR-1, IR-2.

`artifact-store.ts` already has an age sweep, run from `apps/backend/src/open/settings.ts:69` with
`settings.retention.artifactDays`. The design adds a second store with no age floor and a
delete-triggered sweep, and argues only the keying difference. It does not name the store's
construction site, its single owner across `present` (host-tools) and the delete/Open In binder
(apps/backend), its disposer, or the order of the two sweeps. `wire/workspace.ts` reaching into
`host-tools` for the store is not addressed.

Required change: name the store's owner module and construction/disposer, state how it relates to the
existing retention controller (one owner, one order, or one combined controller), and add a residual
for "two retention rules, two triggers" with its trigger.

### CR2-06 — `openDeliveredFile` has no fixed wire contract

Evidence: C-2, D2, IR-3, F11, M8/F14.

The Session remote is parameterized by `params: { id: str() }` (`packages/contracts/src/wire/index.ts`),
so `openDeliveredFile({ digest })` is the right parameter shape. What is missing is the result
contract: whether a refusal is a union arm or a thrown coded error, the success arm's fields, how the
five `OPEN_IN_*` codes and their details are carried, the digest's TypeBox shape, malformed-digest
handling, the check order (resolve session, membership, resolve object, verify, unsafe type, open),
the binder's `Pick<HostServices, …>`, and how `OPENER_*` maps to `OPEN_IN_*`. Row 83 says "a wire
method plus a thin adapter onto `Host`"; it does not define the arm shape. `getAll`-style gateway
tests assert thrown `ChordError`s, and D15 records that Chord errors carry no details, so the choice
decides whether the card can show a specific message.

Required change: write the TypeBox result union (success and each failure arm with field names), the
binder's services, the check order and the opener-to-arm mapping in the design. Compare union return
with a thrown coded error in Alternatives and state why one survives Chord.

### CR2-07 — The opener's safety, port and platform behavior are undecided

Evidence: ZO-4, IC-4, C-6, D12, IR-3, IR-13.

The deny list is name-based and cannot see a `.desktop` with an uppercase extension on a
case-insensitive filesystem, a macro-bearing document, or a ZIP. The opener's "port" is described
only as a function; the port type, its location (`host-workspace` versus `apps/backend`), its default
wiring in `host.ts`, and the timeout's arm are unnamed. The opened path is either the stored object
(a digest name with no extension) or a copy with the original name; the design does not say, and that
decides whether the OS picks the right application. Windows has no arm. The `.agents`-free
alternative (reveal the containing directory or a neutralized copy) is not weighed.

Required change: state the safety rule (content-type allowlist or an explicit accepted residual), the
opened path and extension, the port type and injection point, the timeout and its arm, and the
Windows result. If the verb changes, that is a user decision.

### CR2-08 — `createGitWorktree` / `create_worktree` have no typed contract

Evidence: D3, C-3, IR-5, F4.

The plan names a result shape but no result type, no error type and no `Result`/throw convention; the
refusal codes are split across two paragraphs (`WORKTREE_NAME_EXISTS` covers four faults in CUJ 4;
`WORKTREE_INVALID_NAME` is missing from the Refusals list; cancellation has no code). The plan never
says whether an existing branch is created, reused or refused, or the exact `from` reject list (a `-`
prefix is rejected, but `..`, an object path after `^{commit}`, and `--` separators are not stated).
`WORKTREE_NOT_A_REPOSITORY` has no detection rule. The `.gitignore` allocation under a concurrent
call is undefined (`mkdir`/`EEXIST`, `open` with `"wx"`). "A cancellation that retains the checkout"
has no `AbortSignal` seam.

Required change: give the primitive and the tool one closed error type, one code table with one code
per condition (branch versus path; invalid name; not a repo; unresolvable `from`; timeout; output
too large; registration; cancellation), the `from` reject list, the branch-reuse rule, the
not-a-repository detection, the allocation primitive, and the cancellation signature.

### CR2-09 — `writeWorkingDirectory` does not emit the change notice, contrary to the design

Evidence: IR-5, F9.

The design says the tool "calls `writeWorkingDirectory` — the writer that commits
`da.working-directory` and emits the change notice". `writeWorkingDirectory`
(`packages/host-tools/src/working-directory.ts:80`) only commits the document. The notice path is
`notify()` in `createWorkingDirectoryTool`, which calls `options.onChanged` and refreshes the
directory mirror. `create-worktree.ts` has no access to those callbacks, so "the effective directory
moves" and the session notices are left as an implementation choice.

Required change: name how the worktree tool emits the same `DirectoryChange` notice (reuse the
working-directory writer plus the `onChanged` callback, or give the writer the notice seam), and
update the claim in Piece 1.

### CR2-10 — `create_worktree`'s permission, fence, registration and model-facing behavior are asserted, not specified

Evidence: D8, IC-6, IR-5, F4.

"All eight families; `mutating` included" is not a classification. The `fenced` verdict decides
whether the tool can create a branch and directory under `read-only`; the design does not state it.
The registration site (`mutatingTools` before the name filter, the `"working-directory"` extension
pattern, `boundedCandidates`), the structured output schema, the description, the refusal `details`
shape, the child-exclusion decision (the design says a child may call it, but does not say it is not
in `childExcludedTools`) and the prompt-guidance sentence are missing. `.agents` is also the user's
skill/definition namespace (CR2-14).

Required change: write the eight verdicts, the read-only refusal, the four registration edits, the
output/description/refusal details, the child rule, and the guidance rule. State how the model is
meant to choose this tool over `bash git worktree add`.

### CR2-11 — `present`'s pin step has unstated read, schema and failure behavior

Evidence: D6, C-5, IC-4, IR-4, S8-5, F3, F7.

`presentOutputSchema` is closed and the new `digest`/`size`/`pinned` fields are not declared there, so
what the model sees is undecided. The read target (the jail-inspected original path versus the
resolved symlink target), the read API, the non-`not_found` `FileError` arm, and whether
`checkPresentable`'s secret gate wraps the read are unstated. `PRESENT_PIN_FAILED` is not in
`PresentRefusalCode` and has no message or details. A call can read and write up to 4 × 2.4 MB ≈
9.6 MB, and the aggregate bound is absent. `present` keeps one entry per path while the store would
put both entries, and the card is keyed by `file.path`. The canonical wording of "one commit after
all puts" is owned in three places.

Required change: state the read (after the secret gate, from the resolved target), declare the output
schema owner, the aggregate bound, the duplicate-path rule, the over-cap `pinned: false` result and
the `PRESENT_PIN_FAILED` details. Keep one owner for the rule and one for its proof.

### CR2-12 — The detailed range has no file boundary, phases or owners for its deliverables

Evidence: CD-2, CD-3, IR-6, S1, S5, S6, S8-4.

The standard asks for exact repository-relative paths marked Create/Modify/Delete; the plan is prose.
It names no phase checkpoints, no statement of what must land together (`classification.test.ts`
walks the installed surface; the tool and its row must land together), and step 7 promises
architecture rows and README edits without naming them. The three new fields have three owners, and
the plan restates the architecture's runner rationale.

Required change: add a Create/Modify/Delete file table, phase the work at buildable checkpoints, name
the architecture rows and package README edits in step 7, and reduce the plan to file-level actions
whose rules stay in the feature range.

## 🟡 Majors

### CR2-13 — Digest and path are two identities for one declaration

Evidence: IC-3, S8-5, IR-4.

`presentedFilesOf` already skips a same-path file within a turn
(`packages/host-session-view/src/present.ts:766`) and the card keys by `file.path`
(`chat-deliverables-card.tsx:103`). A revised report re-presented at the same path in one turn keeps
the first digest, so the card names the new file and Open In opens the old bytes. Retention and
membership are digest-keyed; rendering is path-keyed. The two dedupe points and the card's key need
one stated identity.

Required change: state `(path, digest)` as the declaration identity, replace on a same-path
re-present, and make the card render the recorded declaration's own digest and key by the declaration,
not by a path→digest lookup.

### CR2-14 — The nested pool collides with `.agents` as the user's namespace and changes discovery

Evidence: IC-1, ZO-3, D14, S8-7, F6.

`<workspace>/.agents/skills` and `<workspace>/.agents/agents` are user roots; `tree.ts` keeps
`.agents` visible. A machine-owned pool of full checkouts there duplicates the tree in `@` discovery,
can change which instructions and definitions apply after a `cd`, and is invisible to D7's future
git-change producer. Parent verification: this workspace already has `.agents/worktrees/` with
dsh-created checkouts, a pool `.gitignore` containing `*`, and a root `.gitignore:39` exclusion. So
the design follows an existing local practice, but it must say so and must state the reuse/refusal
rule for a workspace whose pool already exists. It records neither the discovery effects nor the
branch/worktree accumulation in the user's `.git` when cleanup is out of scope. The `.gitignore` rule
has three homes.

Required change: cite the existing `.agents/worktrees` practice and the root exclusion; state the
reuse/refusal rule for an existing pool; decide and record whether `.agents` is reserved for user
config or shared with machine state; state the effects on file-reference discovery, instructions
discovery and D7; add the branch/checkout accumulation residual and its trigger; give the
`.gitignore` rule one owner.

### CR2-15 — The client seam has no state, callback type or wire path

Evidence: C-9, D2, M8, IR-7, IR-8, IR-9, S8-6.

`ChatDeliverablesCard` has `renderActions(file)` but `ChatMessageList` has no such prop and the route
owns the view through `useSessionView`. The plan does not say which component holds the transient
message, the callback's type, whether it goes through `callSession` or a `client-connection` wrapper,
where the show-only-if-`digest` rule is checked, or whether the client tool row is a case card or the
generic card. The card's header comment ("no native open/reveal") becomes false.

Required change: name the callback chain and its type, the state owner, the single gate for the
action, and the card/architecture comment updates. Decide the client tool row behavior.

### CR2-16 — The verification plan does not identify its evidence

Evidence: IR-6, CD-5, CD-6, F1, F2, S7.

`packages/host-tools/src/present.test.ts` does not exist; `index.test.ts` does exist; `git.test.ts`
and `classification.test.ts` are extended; `create-worktree.test.ts` and `delivered-store.test.ts`
are new. The plan lists them flat. The wire acceptance names no case in `host-view.test.ts` or
`gateway.test.ts` (both already mention `delivered`), the `present` fields will break
`apps/backend/src/view.test.ts:595,667` and `host-view.test.ts:837–859` until updated, and the
real-harness `test-harness.ts` opens `MemoryStorage` with no data-directory option for the store
(`test-harness.ts:230`). `jobs.test.ts:848` needs the option or an explicit optional default.

Required change: mark each test file new or extended, name the case or assertion changed in each
existing suite, add the harness data-directory seam, and state the store option's required/optional
choice.

### CR2-17 — Documentation owners and the roadmap lifecycle are misstated

Evidence: IR-10, F1, D13, M9.

Architecture rows are keyed by capability, not file; the store and opener need rows and the
`host-tools` row must distinguish the two stores. `packages/contracts/src/session/README.md` has no
"delivered" text; the owner is `session/index.ts` and its README invariants. The card's header
comment and the `present` description/header/`classification.ts` reasons need one stated rule. The
roadmap says finished work leaves the file; the design says the D8 row changes wording and is removed
on ship.

Required change: name each architecture row and README edit by capability and file, state one rule
for the model- and client-facing descriptions, and state the roadmap edit as removal on ship (or a
separate change).

### CR2-18 — The worktree tool's value over the shell command is asserted

Evidence: ZO-1, S8-3.

`working_directory { cd }` plus `bash git worktree add` already produces a checkout inside the jail.
The design adds a typed tool, a second git runner, a permission row, a classification row, a client
row and eight codes, and never shows a case the shell cannot do. The model guidance that would make
the tool preferable is a one-line step-2 item.

Required change: justify the typed tool against the shell (a stable refusal, the notice write, the
effective-directory move, the `.gitignore`, or the name grammar), or cut it to guidance. The
justification is the design's, not the reviewer's.

### CR2-19 — The model-visible rule's justification and the pin's secret surface

Evidence: D6, D10, ZO-7, IC-4.

The rule argues "the digest is logged, therefore the rule holds"; that is tautological, and "the
store is re-derivable by digest" is false. Separately, the pin turns a path-only `present` into a
read of every byte and a durable copy outside the workspace; the secret-path gate must wrap the read,
and the design does not say whether `OPEN_IN_*` refusals are model-visible. The `present` row's
`secretGated: excepted("carries paths, never file contents")` becomes false.

Required change: reword the model-visible paragraph to the fact (the model sees the path and digest,
never bytes), state the secret gate on the read, state whether a refusal reaches the model, and
correct the `present` classification rationale.

### CR2-20 — The pin bound borrows a constant with a different meaning and degrades the common deliverable

Evidence: ZO-6, D4, C-5, IR-12, CD-4.

Decision 7 reuses `ATTACHMENT_MAX_TOTAL_BYTES` (2,400,000) as a per-file cap; its own comment at
`packages/contracts/src/attachments.ts:52` defines it as the total decoded bytes across one
submission, sized for the gateway's 4 MiB frame. Line 39, cited in the decision, is
`ATTACHMENT_MAX_TEXT_BYTES`. A 6 MB PDF — the ordinary deliverable — gets no Open In at all. The
per-call total, capture per turn and worst-case store size are unstated.

Required change: own a `DELIVERED_FILE_MAX_BYTES` (or state "equal today" with a reason), correct the
citation, state the per-call total and the over-cap model-visible result, and decide whether the
over-cap file gets a click-time fallback.

## 🟢 Nits

### CR2-21 — Record hygiene, terminology and tense

Evidence: C-1, C-10, C-11, C-12, C-13, M1–M9, N1–N6, D7, D11, S4, S5, S6, S8, ZO-8/9/10/11/12, F15.

- The Terms block gives owners but no definitions; define each term in one clause.
- Status narration of "the round" and the first review; "the round" is undefined; remove it or
  name the review cycle by path.
- The same rule is stated in two or three sections (jail root, latest-only document, no age floor,
  digest-never-path, model-never-bytes); the `.gitignore` rule and the `present` fields have three
  owners.
- Alternatives repeat the artifact-store rejection twice and re-state the round's rejections; merge.
- "Seven decisions" against eight; count by name or drop the count.
- Line numbers in the plan and the dsh precedent paths drift or are unverifiable; use symbols and
  delete or pin the external references.
- Mixed tense for unbuilt behavior; adopt present indicative for specification and past for existing
  repository facts.
- Weedy invariants (`0700`/`0600`, fsync sequence, `GIT_NO_LAZY_FETCH`, `lstat`) belong in the tests;
  keep two invariants in the design.
- Two refusal namespaces (`OPEN_IN_*`, `OPENER_*`) need one mapping.
- CUJ run-in bold labels are not headings; the "deliberately"/"cohere around"/"conventional" wording
  is evaluative rather than factual.

Required change: one editing pass for ownership, terminology, tense and duplication; no behavioural
change.

## Traceability matrix

| Consolidated item | Raw findings |
| --- | --- |
| CR2-01 | ZO-1, ZO-2, IC-8, D7, S8-2, IR-6, CD-2, CD-3 |
| CR2-02 | D1, C-4, S3, IC-7, IR-2, IR-11 |
| CR2-03 | IC-2, D5, S8-6, IR-14, F10 |
| CR2-04 | D6, C-4, IR-2, IC-2, S8-5 |
| CR2-05 | ZO-2, S8-1, D9, IR-1, IR-2 |
| CR2-06 | C-2, D2, IR-3, F11, M8, F14 |
| CR2-07 | ZO-4, IC-4, C-6, D12, IR-13 |
| CR2-08 | D3, C-3, IR-5, F4 |
| CR2-09 | IR-5, F9 |
| CR2-10 | D8, IC-6, IR-5, F4 |
| CR2-11 | D6, C-5, IC-4, IR-4, S8-5, F3, F7 |
| CR2-12 | CD-2, CD-3, IR-6, S1, S5, S6, S8-4 |
| CR2-13 | IC-3, S8-5, IR-4 |
| CR2-14 | IC-1, ZO-3, D14, S8-7, F6 |
| CR2-15 | C-9, D2, M8, IR-7, IR-8, IR-9, S8-6 |
| CR2-16 | IR-6, CD-5, CD-6, F1, F2, S7 |
| CR2-17 | IR-10, F1, D13, M9 |
| CR2-18 | ZO-1, S8-3 |
| CR2-19 | D6, D10, ZO-7, IC-4 |
| CR2-20 | ZO-6, D4, C-5, IR-12, CD-4 |
| CR2-21 | C-1, C-10, C-11, C-12, C-13, M1–M9, N1–N6, D7, D11, S4, S5, S6, S8, ZO-8–12, F15 |

## Rejected reviewer claims (parent-verified)

| Claim | Why it is rejected |
| --- | --- |
| `egm-design` D2: "Session methods take the session id first, so `openDeliveredFile({ digest })` cannot state its session" | The `Session` remote is parameterized by `params: { id: str() }` (`packages/contracts/src/wire/index.ts:320–322`); the per-session remote supplies the id, and the method correctly omits it. The real defect is the unstated result/error shape (CR2-06). |
| `egm-design` D2: "a union return is a new wire shape the design says it does not add" | A union is a method result schema, not a new remote, socket or version; `submit` already returns a status union. The result shape is still missing (CR2-06). |
| `egm-structural` S1: "`docs/architecture.md` has no `present`/`Presented` mention" | Row 71 owns `da.presented` and names `present.ts`. |
| `egm-structural` S1: "the dedicated Risks and Mitigations section is absent" | It is at line 365 of the target. |
| `egm-structural` S7: "`create-worktree.test.ts` and `delivered-store.test.ts` exist" | Neither file exists; they are new. |
| `egm-style` F1: "`host-view.test.ts` has no `delivered`" | It has five `delivered` occurrences; the missing part is a named case, kept in CR2-16. |
| `egm-style` F2: "`present.test.ts` exists" / "`index.test.ts` is new" | `present.test.ts` does not exist; `index.test.ts` does. The new/extended point is kept in CR2-16. |
| `egm-codebase-details` CD-1: "row 83 does not contain the quoted gateway rule" | Row 83 is the "Gateway command" row and contains "No new remote, socket or version bump." |
| `egm-implementation-readiness` IR-1: "`vp run test` only covers Vitest projects" | `packages/AGENTS.md:15` says `vp run test` is the complete test gate; `vp test` covers only Vitest projects. |
| `egm-codebase-details` CD-4 and `egm-implementation-readiness` IR-12: the constant is at `attachments.ts:39` | It is at line 52; line 39 is `ATTACHMENT_MAX_TEXT_BYTES`. The substance is kept in CR2-20. |
| `egm-implementation-readiness` IR-1: `test-harness.ts:189` is the `createHostTools` call site | The call is at line 194; line 189 is the artifact-dir line. Kept as an anchor correction in CR2-12/CR2-16. |

## Cycle close

The target is byte-identical to the reviewed revision
(`a0229ee78a9094f25a33f3ac0dc4af942e64f425c0563c0bcbe30094fead47e7`). This review wrote only
`docs/designs/reviews/2026-11-17-worktrees-attachments-open-in/02/`. Two differences outside that
folder appeared while the cycle ran and are not this session's writes: another session is running a
cycle on `docs/designs/2026-11-17-lsp-diagnostics-navigation.md` (`Status` change), its
`reviews/2026-11-17-lsp-diagnostics-navigation/02/` folder, and `docs/designs/SITEMAP.md` (which now
also lists this design as `proposed`). The review's evidence stands for the target revision; the user
should confirm the concurrent work before the review-evidence commit.
