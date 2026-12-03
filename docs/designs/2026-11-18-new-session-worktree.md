# New-session worktree control

Status: implemented
Date: 2026-11-18
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-18-new-session-worktree/09

## Overview

A fresh session's empty hero carries a branch pill and a `New worktree` checkbox. The checkbox records
an intent; the first prompt submit carries that intent to the host. Before the host writes its message
journal, it creates `wt-<first eight lowercase hex digits of the session UUID>` at
`<workspace>/.agents/worktrees/<branch>` from `HEAD`, writes the session's effective directory, and
submits. The host admits the submit and records it durably (a `SubmissionRecord` carrying the submit's
`requestId`), publishes that admitted record as `SessionView.submission`, and journals the message.
Only that receipt retires the page's durable outbox entry. A creation refusal leaves the draft and the
host journal untouched. A reload before the receipt keeps the outbox entry; the dock offers a retry,
and the retry reuses the entry's own `requestId`, which the host deduplicates, so a send the host
already admitted is never sent twice. A failed directory commit refuses `CHECKOUT_DIRECTORY_FAILED`
and leaves the checkout for the reader to remove.

Terms used throughout: the **hero** is the empty session page above the composer; the **hero seat**
(`heroAccessory`) is the `ChatPanel` slot the session hero shares with the blank index page's
workspace row; the **worktree offer** is the pill and checkbox rendered there; the **dock** is the
composer's outbox notice; the **rail** is the session list; the **composer seat** is the input row the
approval card takes over; the **pool** is `<workspace>/.agents/worktrees`.

Creation is one host admission inside `Session.submit` and the host's `submitSession`, not a separate
wire call. The hero reads the shipped `SessionView.git` summary, extended with three independently optional
facts read at the fixed root; it has no branch read of its own and no base menu. Under `ask`, the host
registers one broker approval with `Create branch <name> from HEAD` and parks no run status, because
no run exists yet; the card is live only while the submit call is, and a reload cancels the creation.
`auto` proceeds; `read-only` refuses before git. The subagent refusal reads the one durable header
fact, never the session id's shape. There is no discard verb, no adoption rule and no fork-policy
change: the shipped `da.working-directory` fork stays `current`, and the next send after a failed turn
uses the checkout that exists.

## The Problem

**The first turn runs at the root unless the model asks.** The only way to start a session in a
worktree is to create the session at the workspace root and ask the model to call `create_worktree`.
The first turn therefore runs in the primary tree, the reader must know the tool and the grammar, and
the checkout appears only after a tool call.

**The empty hero carries no git facts.** It does not name the current branch or say whether the
workspace can host a checkout. A reader who wants isolation has to type the request.

**Creating on the toggle would strand work.** Ticking the box must not create a branch; only the first
submit writes.

**A refusal must not eat the message.** The host admission runs before the host journal. Its refusal
returns through the submit call; the page restores the draft.

**A reload must not eat the message either.** The admission can run for the 300-second git add plus
the approval wait. The page's draft clear and outbox dispatch are not proof that the host owns the
words; only the host's durable submission record is. Until that record exists the outbox entry stays
durable, and a reload hydrates it. The admitted record is the receipt: the host publishes its
`requestId` and `submissionId` in `SessionView.submission`, the page retires the entry only on that
match, and the retry path reuses the entry's `requestId`, which the host deduplicates.

Today a composer send journals one entry per session before the wire call: the entry carries the
request's `requestId`, a storage key and the states `sent` (the call left with it) and `restored`
(read back after a reload), and a refused send keeps it as `failed`. This design changes one thing:
the host's receipt, not the call's answer, retires the entry, and retiring a restored entry also
clears the draft that restore wrote.

**The session's directory is not its workspace binding.** The cwd is fixed at creation and is the
workspace root: jail root, sandbox root and registry binding. The effective directory is the directory
`da.working-directory` names; absent means the root. `primeContexts` reads it before each submit and
the effective-directory wrap sets each call's cwd.

**The offer must match the host's checks.** A plain directory, a subdirectory workspace, an unborn
branch, `read-only`, a non-blank session and a session with another effective directory cannot host
this checkout. The hero hides or disables wherever the view carries the fact; the host enforces every
case, including a concurrent admission, which the in-flight guard refuses.

## Goals

1. A fresh session's empty hero shows the current branch and a `New worktree` checkbox when
   `SessionView.git` says the workspace is a repository at its root, HEAD has a commit, and the
   preset is known and not `read-only`. A detached HEAD has a commit, so it is ready and creation uses
   `HEAD`. Outside a repository and on a subagent row the offer is absent; a subdirectory workspace,
   an unborn branch and a `read-only` preset disable it with the reason.
2. The first prompt submit with the box checked creates the checkout before the host journal and
   submits only after it exists. A refusal leaves the draft and the host journal untouched. The outbox
   entry stays durable until the host's admission receipt; a reload before it keeps the entry and the
   dock offers a retry, and the retry reuses the entry's `requestId` so the host deduplicates instead
   of writing a second message.
3. The branch is `wt-<8 lowercase hex of the session UUID>`; the checkout is
   `<workspace>/.agents/worktrees/<branch>`. A repeated submit never creates a second branch: a
   recorded own checkout continues to the journal, any other recorded directory refuses
   `CHECKOUT_ALREADY_SET`, an unrecorded existing checkout refuses `WORKTREE_EXISTS`, and a concurrent
   admission refuses `CHECKOUT_IN_PROGRESS`.
4. Every refusal is one member of a closed, typed union, names the field or path at fault, and states
   the reason in one sentence. The operation never forces, reuses a branch it does not own, or writes
   outside the pool. There is no adoption rule.
5. The host refuses under `read-only`, outside a git work tree, below the repository root, after the
   first committed entry, with another effective directory, for a subagent, and while another
   admission for the same conversation is in flight.
6. Under `ask`, creation uses the one pure permission helper and the existing approval broker with
   the shipped `Create branch <name> from HEAD` summary. Denial refuses `CHECKOUT_NOT_APPROVED`;
   `auto` has no card. The approval is call-bound: a reload aborts the wait and forgets the card, and
   the creation does not proceed.
7. Once a session has a checkout, the hero offer disappears. `SessionView.checkout`,
   `ChatChangesChip`'s `· worktree` suffix and its Checkout title are the durable surface; no second
   chip.
8. The change adds no runtime dependency, no second git implementation, no new `Session` method and no
   new branch read; `GitSummaryView` gains three independently optional facts about the fixed root,
   and one pure permission helper serves both callers.
9. A fork keeps the shipped `da.working-directory` policy (`current`); this feature does not change
   where a fork starts.
10. The benefit is the isolated first turn: the first model turn's tool calls run with the checkout as
    cwd even when the model never calls `create_worktree`.

## Non-Goals

- **A base-branch picker.** Creation is from `HEAD`; the model tool still accepts any ref.
- **A branch-name input.** The generated name is not editable.
- **A separate `createCheckout`/`discardCheckout` wire method.** The admission is one submit.
- **A run-status park for the approval.** No run exists when the request is made, so the broker
  carries it with no `da.session-status` write and no rail or row waiting mark.
- **A durable approval or a durable pending-create document.** The approval is call-bound; a reload
  cancels it. The outbox entry is the durable holder of the words, not a new document; the receipt is a
  projection of the submission record, not a second document.
- **An adoption rule or an ownership predicate.** A failed directory commit refuses; it does not
  adopt the checkout on the next submit.
- **General cleanup or a discard verb.** A checkout created before a failed turn is kept; the reader's
  `git worktree remove` and `git branch -D` are the removal.
- **A fork-policy change.** `da.working-directory` keeps `fork: "current"`; a fork inherits the
  shipped behavior.
- **A worktree entry point elsewhere.** Only the empty hero, no second header chip, no rail badge
  (`SessionSummary` carries no checkout fact and this design adds none).
- **A change to `create_worktree`.** It keeps its schema, permission row and child exclusion.
- **Worktrees in `read-only` sessions.** No override.
- **A durable checkbox request.** The checked state is page state; the outbox entry is the durable
  holder of an already-sent message.
- **A pool count.** The checkbox title names the removal command; the growth is a roadmap residual.
- **Automatic retry or repair.**
- **Subagent sessions.**
- **Changing the sandbox or running git unconfined.**

## Open Questions

None. Decisions 1–2 are the user's drafting answers; Decisions 7 and 11 are the user's scope
answers; Decisions 16–22 are the user's resolution answers. Decisions 24–25 record the user's
implementation-time clarifications; the six fixed mechanisms remain unchanged.

## Decisions (2026-11-18)

1. **Surface and timing: the empty hero, created on the first submit.** Choosing a workspace still
   creates the session. The checkbox records an intent; the first submit creates before the host
   journal.
2. **Branch name: `wt-<8 hex of the session UUID>`.** The branch and directory are the first eight
   lowercase hex characters of the session's UUID.
3. **The checkout moves the effective directory, not the cwd.** `da.working-directory` records it; the
   fixed root remains the jail, sandbox and registry binding.
4. **A recorded own checkout continues; another recorded directory refuses.** The admission compares
   the recorded directory with this session's generated path. It does not adopt an unrecorded
   checkout.
5. **Read-only refuses; `ask` and `auto` allow.** Under `read-only` the host refuses before any git
   process. Under `ask`, Decision 12 applies.
6. **A failed directory commit refuses `CHECKOUT_DIRECTORY_FAILED`.** The checkout remains; the
   reader removes it with `git worktree remove` and `git branch -D`.
7. **No base menu.** Creation is from `HEAD`.
8. **No notice; the existing field and chip are the durable surface.** Creation commits the document
   and re-presents; it writes no `working-directory` notice into a transcript with no turn.
9. **The hero reads the shipped summary, extended with three independently optional facts.**
   `GitSummaryView` gains `repository`, `workspaceIsRoot` and `head`; `SessionView.git` is the only
   read, and each fact is absent rather than guessed. `workspaceIsRoot` compares the read root's
   `git rev-parse --show-toplevel` with that same read root; `head` is `attached`, `detached` or
   `unborn`. The facts describe the read root; in every state where the offer renders that root is the
   fixed root, and a recorded checkout is excluded by `view.checkout`.
10. **The checkout copy arm is shipped.** `copyView` already copies `SessionView.checkout`;
    `copy.test.ts` pins the present arm. The three new summary facts are copied beside `branch`, and
    `SessionView.submission` is copied whole.
11. **The admission is one submit.** The wire `submit` argument and the host's `submit`/`submitSession`
    methods gain an optional `checkout` boolean; the host creates before the journal; there is no
    `Session.createCheckout` method.
12. **Approval is the existing broker, call-bound.** The host registers one broker request for
    `Create branch <name> from HEAD` under `ask`, with the session id as the call identity and no
    run-status park (no run exists yet); denial is `CHECKOUT_NOT_APPROVED`; `auto` skips. The wait has
    no deadline: a reload or a page close aborts it and the creation is cancelled. The broker queues
    approvals per session and draws the head; the in-flight guard refuses a second checkout admission
    `CHECKOUT_IN_PROGRESS` before it can register another card, and a tool approval already queued for
    the session is drawn first.
13. **The pool cost is documented and residual.** The checkbox title names the removal commands; a
    `B16-R1` roadmap residual names the crash residue and its trigger. No count is read.
14. **The page uses one fact set.** `SessionView.git`, `SessionView.gitError`,
    `SessionView.submission`, `view.blank`, `view.checkout`, `view.permission?.preset` and the listed
    summary row's `origin` decide the offer; the submit carries `checkout` only while
    `offer.kind === "ready"`, so a state the page cannot see is never sent. The host's checks are
    final.
15. **The benefit is the isolated first turn.** The first model turn's tool calls run with the
    checkout as cwd even when the model never calls `create_worktree`.
16. **The host admission receipt retires the outbox.** `SessionView.submission` is the latest
    submission the host durably admitted (`{ requestId, submissionId }`), not the latest committed
    entry: the durable `SubmissionRecord` carries the `requestId` and exists while the input is still
    `queued`. `packages/host-session/src/submit.ts` already reports each admission through
    `noteSubmitAdmission`; that seam gains the `requestId` (and the `queued` arm gains the
    `submissionId`), `apps/backend/src/view/cache.ts` stores it on `queued`/`placed`, clears the
    stored receipt only when the `admitting` request's `requestId` matches it, and leaves another
    submit's receipt alone; `feed.ts:reloadPresentation` seeds the cache once per open from the latest input record that carries
    a `requestId` at open. The page retires its durable outbox entry only through `acknowledge` on a
    matching `requestId`, reading `pending[sessionId]` and then `failed[sessionId]`; `sendPrompt` no
    longer acknowledges a successful call; `dispatch` keeps the stored entry (the key and the JSON)
    and marks the in-memory entry `sent`, and the stored JSON carries `sent: true` so a reload
    restores the entry and the first frame that carries the receipt retires it; a `restored` entry
    blocks the next
    `journal` until it is retired or dismissed; the retry
    reuses the entry's `requestId`, which the host deduplicates, so a retry after a silent admission
    returns the existing submission instead of writing a second message. The retirement effect is the
    only `acknowledge` caller, and it clears the composer draft when the draft still holds the retired
    entry's text.
17. **The `ask` approval is call-bound; a reload cancels the creation.** The broker's pending wait
    belongs to the live submit call and has no deadline. A reload aborts the wait, forgets the request
    and leaves the outbox entry for the next send; the broker queues approvals and draws the head, and a
    tool approval already queued for the session is drawn before the checkout card.
18. **No adoption.** A failed directory commit refuses `CHECKOUT_DIRECTORY_FAILED`; the next send
    uses the effective directory that was written only when the document commit succeeded. A checkout
    without a recorded directory is never adopted.
19. **The permissions decision has one owner.** `packages/host-tools/src/permission.ts` exports one
    pure `sessionMutationPermission({ preset, isSubagent })` returning
    `refuse("read-only") | refuse("subagent") | ask | allow` in the shipped gate's order (`auto`,
    then `read-only`, then the child rule, then `ask`), and the one
    `readSessionMutation(read, defaultPreset)` that owns the document read's catch and default.
    `SessionMutationPermission` is the pure function's type. The permission gate and this admission
    are its two callers; the gate's behaviour is unchanged and it has no order pin to keep: its
    `auto` arm returns before `read-only`, which is why the helper lists `auto` first. The admission
    refuses a
    subagent before the preset (`CHECKOUT_NOT_TOP_LEVEL`, unconditional under every preset), then calls
    the helper with `isSubagent: false` by contract, so the helper's `subagent` arm serves the gate
    only.
20. **The host sentence is the reader sentence.** The gateway carries `error.message` in the
    `PluginError`; the page renders it and falls back to `Could not create the worktree.` There is no
    second sentence table.
21. **The hero facts are per-fact optional.** A failed `git rev-parse --show-toplevel` drops only
    `workspaceIsRoot`; it never replaces the changes summary with `gitError`.
22. **The pool growth is a residual, not a count.** The roadmap row `B16-R1` is `residual` with the
    trigger "a reader reports an unattributable `wt-*` branch or a pool checkout". No pool read is
    added.
23. **One admission at a time per conversation.** `createSessionCheckout` owns a per-conversation
    in-flight set; a second admission while one runs refuses `CHECKOUT_IN_PROGRESS` before any git
    process, so two tabs cannot race a creation. The shipped primitive still refuses an existing
    branch or destination (`WORKTREE_EXISTS`); the guard makes the second submit's outcome
    deterministic.
24. **Implementation clarification approved by the user (2026-11-18).** The cold receipt seed
    includes terminal admitted input records (`done` and `unanswered`) as well as `queued` and
    `placed`: Pi 1.5.2 changes the record's status after admission, but the host still owns those
    words. An admission refusal creates no record; `refused` is a host publication phase, not an
    SDK submission status. A newer `write` or `continue` is skipped, not evidence to drop an older
    keyed input in the bounded page. This corrects the filter, not the receipt mechanism.
25. **Concurrent ordinary sends refuse while checkout admission is in flight (user approved,
    2026-11-18).** Both submit paths consult the existing service guard, even with `checkout: false`;
    the false arm performs no reads or writes when the guard is clear. After an approval wait the
    service rechecks permission, committed entries and the recorded directory before mutation. A
    successful requested checkout also hints the existing presentation feed before submit, so a
    later input refusal still shows the retained checkout; no new fact or feed is added.

## Critical User Journeys (CUJs)

**CUJ 1 — start in a worktree.** A blank session at a repository root on `main`, preset `auto`. The
hero shows `main` and an unchecked box. The reader checks it and sends. The submit carries
`checkout: true`; the host creates `wt-1a2b3c4d` from `main`, writes the effective directory, admits
the submit (the durable record carries the request's `requestId`), publishes
`SessionView.submission`, and journals the message; the page retires the outbox entry on the receipt.
`ChatChangesChip`'s `· worktree` suffix appears; the first turn's tool calls run with the checkout as
cwd even though the model never calls `create_worktree`.

**CUJ 2 — detached or unborn HEAD.** Detached shows the pill `Detached HEAD` (from `head`, never from
`branch`) and an enabled box; creation uses `HEAD`, which resolves to the detached commit. Unborn
shows the branch name from `branch`, disables the box with `The branch has no commit yet.`, and the
host refuses `WORKTREE_UNRESOLVED` naming `HEAD` if called.

**CUJ 3 — unchecked.** The submit carries `checkout: false`; no git write; the root run is unchanged.

**CUJ 4 — read-only.** The box is disabled with the read-only sentence; a direct submit refuses
`CHECKOUT_READ_ONLY`.

**CUJ 5 — not a repository.** `view.git.repository` is false; the control is absent; a normal submit
proceeds.

**CUJ 6 — subdirectory workspace.** The pill names the branch; the box is disabled with the
subdirectory sentence; the host refuses `WORKTREE_UNRESOLVED`.

**CUJ 7 — name taken.** A branch or path `wt-1a2b3c4d` exists manually; the host refuses
`WORKTREE_EXISTS` naming it; the draft stays. The page's sentence names `git worktree remove` and
`git branch -D`.

**CUJ 8 — the send fails after creation.** The host created the checkout and wrote the directory, but
the submit is refused; the draft returns and the checkout remains. The next send uses the checkout;
the reader removes it with `git worktree remove`/`git branch -D` if they do not want it. There is no
discard verb.

**CUJ 9 — reload during creation.** The reader sends with the box checked; the page clears the draft
and keeps the outbox entry durable. The reader reloads while the host is adding the worktree. The call
aborts; the outbox hydrates; the dock shows the entry with Retry; the host's submission record does
not exist, so the retry is an ordinary admission under the entry's own `requestId`. If the host had
admitted the submit (the record exists), the reloaded page reads the receipt on its first frame and
retires the entry without a retry; a retry raced against that admission reuses the same `requestId`,
the host returns the existing submission, and no second message is written.

**CUJ 10 — a command first.** `/plan`, `/compact` and `/goal` are intercepted in `onSubmit` before
`sendPrompt`, so no submit carries `checkout` and nothing is created; each clears only the composer
draft; the checked state survives while the hero renders; the next ordinary submit carries
`checkout: true`.

**CUJ 11 — abort.** A client abort after the worktree is allocated returns `WORKTREE_COMMAND_FAILED`
with `retained: true`; the host journal has no message; the draft is restored; the checkout may
remain. A pre-allocation abort is the same code without `retained`.

**CUJ 12 — directory commit failed.** The checkout exists, `da.working-directory` is absent; the host
refuses `CHECKOUT_DIRECTORY_FAILED` naming the path and the diagnostic. The checkout remains; the
reader removes it. There is no adoption.

**CUJ 13 — `ask`.** The reader sends with the box checked; the host registers one broker approval
(`create_worktree`, `Create branch wt-1a2b3c4d from HEAD`) and publishes it; the card takes the
composer seat while the rail draws nothing (no `da.session-status` write, because no run exists).
Approve creates; deny refuses `CHECKOUT_NOT_APPROVED` and leaves the draft; either answer removes the
card.

**CUJ 14 — reload during the approval wait.** The card is showing; the reader reloads. The submit
call aborts, the wait rejects, and `finally` forgets the request. The reloaded page shows the outbox
entry and no card; the host journal is empty and no submission record exists. The next send or the
retry reuses the entry's `requestId`; a host that never admitted writes nothing, so it is an ordinary
admission.

**CUJ 15 — another recorded directory.** A session carries a `da.working-directory` outside this
session's generated checkout (a plain `cd` on a non-blank session, so the hero is not rendered, or a
frame race before the title commits). The page's `view.checkout` is absent, so the offer cannot see
the recorded directory; the submit refuses `CHECKOUT_ALREADY_SET` naming the recorded path and the
draft returns. Nothing is written.

**CUJ 16 — subagent.** The listed row's `origin` is `subagent`; the control is absent. A direct submit
with `checkout: true` refuses `CHECKOUT_NOT_TOP_LEVEL`: `isSubagent` reads the durable header, and the
public id's shape is neither asked for nor refused.

**CUJ 17 — a fork.** A fork copies the entries and `da.working-directory` at `fork: "current"`, so its
`blank` is false: no hero, no offer, no creation. The copied document is the fork's effective
directory from its first turn.

**CUJ 18 — a second submit while the admission runs.** The reader sends with the box checked and sends
again before the first admission finished (a second tab or a fast second Enter). The second admission
finds the conversation in the in-flight set and refuses `CHECKOUT_IN_PROGRESS` before any git process;
its draft returns. The first submit continues; one checkout exists and one message is admitted.

**CUJ 19 — an ordinary send, reloaded mid-run.** A mid-session send on an idle session is admitted;
the page reloads while the run is going. The open seed presents the same receipt, the outbox entry
retires on the first frame and the composer is empty. A retry before that frame reuses the entry's
`requestId`, so the host returns the existing submission and writes nothing.

## Technical Plan (Architecture)

### The flow

```text
ChatSessionPage (empty hero)
  └─ useSessionWorktree (view-only offer from SessionView.git; no host read, no ensure)
       └─ Session.submit / submitSession ({ checkout: boolean, … })
            └─ host session binder (the call's own context)
                 ├─ sessionCheckout (before the journal; one in-flight admission per conversation)
                 │    ├─ header identity + permission helper + committed/root/recorded checks
                 │    ├─ requestHostApproval (ask; no run-status park, no deadline)
                 │    ├─ createGitWorktree from HEAD (the call's signal)
                 │    └─ writeWorkingDirectory (failure refuses CHECKOUT_DIRECTORY_FAILED)
                 └─ sessions.submit (admission record, journal, run) → SessionView.submission
```

One wire call. The binder runs the admission on the submit call's context before the journal: the
approval wait and the git process both abort when the page closes, and a creation refusal returns
through the submit call so the page restores the draft. The host then admits and journals the submit,
publishes the receipt, and the page retires the outbox only on that receipt. The second call cost and
the client-side sequence are gone.

### The hero view

`GitSummaryView` gains `repository?: boolean`, `workspaceIsRoot?: boolean` and
`head?: "attached" | "detached" | "unborn"`; each is independently absent when its own read did not
answer. `head` is present only when the status read answered and the trailer named a recognized
state; an unrecognized trailer is `gitError`.

**One frame and one cache.** The session page renders one `SessionView` per open-feed frame. The view
cache (`apps/backend/src/view/cache.ts`) keeps the per-conversation facts and re-reads them through
its `remember*` methods; `presentation.ts` projects them into the view, and `feed.ts` builds the
frames (`snapshot`, `watchSession`, `loadEarlier`). A `da.*` write publishes no frame of its own, so a
write with no following commit asks the feed to re-present. The hero's facts are ordinary frame facts:
no page read, no second lane.

**The root and the cache key.** The summary is read by `apps/backend/src/view/cache.ts`
`refreshGit(id, cwd, force)`, which writes `gitCache`, keyed `String(conversation.id)` — the internal
conversation id, not the public `session-<uuid>`. The read root is `gitRoot(key, cwd)`: the recorded
`checkoutRoot` **only** when that session's `gitFacts` carry all three of `workingDirectory`,
`checkoutRoot` and `checkoutBranch`; otherwise it is `cwd`. `cwd` is
`storedCwd(view.docs["pi.agent"])` — the session cwd fixed at creation — at all four frame sites in
`view/feed.ts` and in the explicit `gitChanges` read. `checkoutRoot` is set only when the
`da.working-directory` directory is a member of `git worktree list` at `cwd` and differs from it
(`presentation.ts:rememberGitFacts`). `workspaceIsRoot` compares `git rev-parse --show-toplevel` at
that same read root with the read root itself (`canonicalBestEffort`), so a recorded checkout is its
own root and a subdirectory workspace is not. The summary is therefore the checkout's when a verified
checkout exists and the fixed root's otherwise — the same root the header chip describes. After the
admission's `da.working-directory` commit, `rememberGitFacts` observes the recorded checkout, marks
the cache dirty, and the next frame's `refreshGit` reads at that root; creation therefore re-presents
without a forced read.

**Why the hero may read it.** The worktree offer renders only while `view.blank` is true, and `blank`
requires no title, no committed entry, no usage ledger and no live run. The writers of
`da.working-directory` are the `working_directory` tool, the `create_worktree` tool, a subagent child's
creation reset and this admission; the first three need a run, and a fork copies the document together
with entries, so it is never blank. Where the offer renders with a recorded member checkout,
`view.checkout` is present and the offer is `absent`; a recorded non-member directory leaves
`checkoutRoot` unset, so the summary describes the fixed root. The one state the page cannot see (a
recorded non-checkout directory entered in a frame race) is refused `CHECKOUT_ALREADY_SET` by the
admission before any git write. No `summaryRoot` fact is added.

**The read lane.** `readGitSummary` gains `--branch` on its shipped
`git status --porcelain=v2 --branch -z --untracked-files=all` invocation and reads the trailer's
records: `# branch.oid (initial)` is `head: "unborn"`; `# branch.head (detached)` with a
`# branch.oid <sha>` record is `head: "detached"`; any other `# branch.head <value>` is
`head: "attached"` with `branch: <value>`. The trailer replaces the summary read's shipped
`git rev-parse --abbrev-ref HEAD`; `readGitBranch` keeps its own command for `presentation.ts`'s
checkout branch and is unchanged. `branch` keeps its shipped label: `"HEAD"` when detached (the
chip's current text), the branch name when attached, and the unborn branch's name where the shipped
summary read had none. `workspaceIsRoot` is the one new command, `git rev-parse --show-toplevel` at
the same root. `# branch.*` records share the NUL token stream with the change records; they are
dropped before `parsePorcelainV2`, and the fixture compares the header slice.

The precedence is exact and per fact:

- the status read's `notRepository` answer is `{ ...emptyGitSummary(), repository: false }`;
- the status read's `spawnFailed` is `gitError: "git is unavailable"`;
- any other status-read failure is `gitError` and drops every fact;
- a failed `--branch` parse is `gitError` and drops every fact;
- a successful `git rev-parse --show-toplevel` that is not the read root is `workspaceIsRoot: false`;
  a failed read is `undefined` (unknown); the rest of the summary, including the changes chip, is
  returned unchanged;
- `repository` is `true` on a successful status read, `false` only for `notRepository`, and absent
  when the read failed;
- `gitChanges`'s empty fallback keeps `repository` absent (unknown, never "no repository").

The offer treats `false` as `disabled` (a named reason) and `undefined` as `absent`: an unreadable
root is not evidence that the workspace is a subdirectory. An unrecognized `# branch.head` value is a
failed `--branch` parse and takes the `gitError` arm.

The lane's commands are exactly: the `status` read above, `git diff HEAD --numstat -z -M` (the unborn
fallback pair `--cached` plus plain when `HEAD` is absent) and `git rev-parse --show-toplevel`; three
commands typically and four at most, each bounded at 4 s by `GIT_TIMEOUT_MS` and 8 MiB by
`GIT_MAX_OUTPUT_BYTES`. One command is swapped for two facts it cannot supply:
`git rev-parse --show-toplevel` replaces the summary read's `git rev-parse --abbrev-ref HEAD`, and the
branch plus the HEAD state ride the `git status` trailer that is already spawned.

`SessionView.gitError` carries a read failure. The worktree offer is one three-state function over
the view and the listed summary row: `absent` when the row is missing, the session is not blank,
`view.checkout` is present, the row is a subagent, `view.git?.repository !== true`, `head` is absent,
`gitError` is present, or the preset is absent; `disabled` with one reason for a subdirectory
workspace, an unborn branch or a known `read-only` preset; `ready` otherwise. The route sends
`checkout` only while the offer is `ready` and resets the checkbox whenever the offer leaves `ready`,
so a stale checked state cannot carry a creation into a state the page can no longer see. The plan's
§The offer function holds the exact predicate.

`row` is the `SessionSummary` the page's own list read holds for `view.sessionId`; an unlisted session
holds `absent` (the page never derives a host state from an absent field, and `listed` false is not an
empty list). `row.origin` is the same durable header projection the host's `isSubagent` uses; it
cannot bind for a blank child, because a child carries entries and is never blank. The host repeats
every check.

### The admission receipt

`SessionView.submission?: { requestId: string; submissionId: string }` is the latest submission the
host durably admitted for the session. It is a projection of the durable `SubmissionRecord`, whose
`requestId` is the conversation-scoped dedup key and whose `status` may still be `queued`; the record
exists before the `pi.user` entry is placed, so the receipt appears at admission, not at entry commit.
It is the page's proof that the host owns the words.

The order is: the checkout (when requested) → the durable `SubmissionRecord` (`queued`,
`submissionId` allocated) → the receipt in the view → the `pi.user` entry placed (`placed`) → the
run. "Admission" is the record; "journal" is the entry commit; the receipt exists between them.

- **One writer.** `packages/host-session/src/submit.ts` already reports each admission through
  `publish.noteSubmitAdmission` (`admitting`, `queued`, `placed`, `refused`). The seam is
  discriminated, not widened: `{ phase: "admitting"; requestId } |
  { phase: "queued"; requestId; submissionId } | { phase: "placed"; requestId; submissionId } |
  { phase: "refused" }`. `admitting` cannot carry a `submissionId` (it fires before
  `conversation.submit`); `placed` already carries one today, and `queued` gains it.
  `apps/backend/src/view/cache.ts` stores `{ requestId, submissionId }` on `queued` and `placed`;
  an `admitting` clears the stored receipt only when the admission's `requestId` matches the
  stored receipt's `requestId`, so two interleaved submits cannot clear each other's receipt;
  `refused` stores nothing.
- **One cold seed, one owner.** `apps/backend/src/view/cache.ts` owns the fact: `deps.storage` is
  the `ViewCacheDeps` member (`cache.ts:106-125`), `rememberSubmission(id, receipt)` is the one
  writer, and `facts()` reads the memo per conversation. `apps/backend/src/view/feed.ts`'s
  `reloadPresentation` is the one call site, on open, and `SessionFeedDeps` gains `storage`; it
  seeds the memo with a bounded page, not one record (a `write` record can be the newest):
  `deps.storage.scanSubmissions({ conversationId, order: "descending" }, 20, undefined,
  deps.context)`, filtered to the first `type: "input"` record with a `requestId` whose `status`
  is `queued`, `placed`, `done` or `unanswered` (Decision 24). A page without a keyed input
  seeds nothing; an admission refusal creates no record. The
  memo lives in the conversation's cache entry and `noteSubmitAdmission` refreshes it; the seed
  runs on every open, not only after a restart, and a warm frame reads the memo through `facts()`,
  never the store. The internal run-finalizer snapshot explicitly sets `seedSubmission: false`:
  settlement is not an open and cannot clear a valid memo with a bounded page of newer writes.
- **One retirement (M9-1).** The effect in
  `apps/web/app/features/ai/hooks/use-composer-outbox.ts` is the sole successful retirement caller. It
  re-reads the store synchronously before matching and acknowledging; after removal, repeated frames
  and StrictMode effect replay find no matching entry and do nothing. It calls
  `outbox.acknowledge(sessionId, entry.requestId)` when
  `view.submission?.requestId === entry.requestId`. It reads the store's `pending[sessionId]` first
  and then `failed[sessionId]` (the shipped `fail` arm moves the entry there), so a call that failed
  after the host admitted still retires on the matching receipt and the restored draft is cleared.
  It is the notice's `restored`-only selector's opposite: a live send retires on the same rule as a
  restored one.
- **What the send path does.** `sendPrompt` keeps `journal` and `dispatch`; `dispatch` keeps the
  stored entry (the key and the JSON, which now carries `sent: true`) and marks the in-memory entry
  `sent`; `sendPrompt` no longer acknowledges a successful call (the receipt is the only successful
  retirement). A reload of a dispatched entry restores it (`decodeStoredEntry` reads `sent` and sets
  `restored: true`) and the first frame that carries a matching receipt retires it; the brief restored
  flash is the intended "sent, receipt not yet visible" state. A failed call keeps `fail`, which keeps the
  stored entry (the key and the JSON) and marks it `failed` instead of removing the key; the notice's
  Retry reuses the entry's `requestId`, and a late receipt retires the `failed` entry and clears the
  restored draft. The retirement effect is the only `acknowledge` caller, and it clears the
  composer draft only when its current text still equals the retired entry's text; a newer draft is
  never cleared. A late failed call must not restore a request that the receipt already retired.
- **Refusal-notice end state (M9-2).** A live refusal restores the draft and states the host sentence;
  the dock remains restored-only. The failed entry stays durable until a matching receipt, an
  explicit dismissal of its restored dock, or replacement by a new send/retry. Reload restores the
  dock; Retry replaces it under the same request id, not an automatic send.
- **The journal cap.** `journal` admits a new entry only while the held entry is `sent` and not
  `restored`; a restored entry can carry `sent: true` but still holds the door until the receipt
  retires it or the reader dismisses it.
- **Retry.** `onRetryOutbox` keeps `discard` (the one-entry cap needs the slot) and sends the words
  under the entry's own `requestId`; the host deduplicates that key ("a known request ID returns its
  existing submission without writing"), so a retry after a silent admission returns the existing
  submission and its receipt, and a retry the host never saw is an ordinary admission. The retry
  never carries `checkout`, so no second creation runs. After a cancelled approval it sends at the
  fixed root unless a directory was already durably recorded; the page-local checked intent is lost
  on reload (M9-4).
- **What the receipt does not carry.** `SessionSummary` carries no submission fact; the receipt is a
  `SessionView` fact. No new durable document is added.
- **The interval.** A reload before admission restores the entry; a reload after admission retires it
  on the first frame that carries a matching receipt. The "journal committed, receipt not visible"
  window is closed because the record exists before the entry is placed.

### Wire contracts

`SessionView.checkout` keeps its shipped `{ path, branch }` value shape; `CheckoutViewSchema` is its
contract: the schema is extracted, and the inline `Type.Object({ path, branch })` in
`packages/contracts/src/session/index.ts` is replaced by it (the value does not change). `SessionView.submission` is a new optional sub-object (`{ requestId, submissionId }`); the submit
result keeps its shipped `{ submissionId, status }`. The wire member `Session.submit` gains one
optional argument, and the host's two submit methods carry it as their last parameter:

```ts
// packages/contracts/src/wire/index.ts — the existing `submit` args object only.
/** The first submit's worktree intent; the host creates before its journal. Optional, defaults to false. */
checkout?: boolean
```

```ts
// apps/backend/src/host-contract.ts; the gateway port mirrors `submitSession`.
submit(text, requestId, attachments?, context?, clientTimeZone?, checkout?: boolean)
submitSession(id, text, requestId, attachments?, context?, clientTimeZone?, checkout?: boolean)
```

`submitSession` is a `Host`/`GatewayHost` method, not a second Chord method: the wire contract changes
in one place (the `submit` args object), the gateway destructures `checkout` and forwards it as the
trailing `runtime.submitSession(...)` argument, and no `createCheckout`/`discardCheckout` method is
added. `GitSummaryView` gains the three optional facts; `SessionView` gains `submission`.

The binder (`apps/backend/src/wire/session.ts`) resolves the public id once and passes the resolved
conversation and the submit call's own context to the checkout service; the root `submit` passes
`root.id`:

```ts
submit: async (text, requestId, attachments = [], callerContext = BACKGROUND_CONTEXT, clientTimeZone, checkout = false) => {
  await sessionCheckout({ conversationId: root.id, context: callerContext, checkout });
  if (checkout) presentation.refreshSession(root.id);
  return sessions.submit(String(root.id), text, requestId, attachments, callerContext, clientTimeZone);
},
submitSession: async (id, text, requestId, attachments = [], callerContext = BACKGROUND_CONTEXT, clientTimeZone, checkout = false) => {
  const conversationId = resolveSession(id);
  await sessionCheckout({ conversationId, context: callerContext, checkout });
  if (checkout) presentation.refreshSession(conversationId);
  return sessions.submit(String(conversationId), text, requestId, attachments, callerContext, clientTimeZone);
},
```

A creation refusal is a thrown `SessionCheckoutError` mapped by the gateway; the submit result is
otherwise unchanged.

### The creation operation

`apps/backend/src/open/session-checkout.ts` owns the factory the host constructs once and
`HostServices` carries as `sessionCheckout`. Its deps:

```ts
export interface SessionCheckoutDeps {
  readonly runtime: SessionRuntime;
  readonly context: SessionContext;
  /** The one transcript read: the committed-entry check. */
  readonly presentation: Pick<Presentation, "readTranscript">;
  /** The one pure preset/child decision; the tool gate is its other caller. */
  readonly permission: SessionMutationPermission;
  /** The waiting-decision broker and this app's Chord wait; the request itself is this module's. */
  readonly approvals: HostApprovalDeps;
  /** The one subagent authority: the durable header's origin, projected by `open/subagents.ts`. */
  readonly isSubagent: (sessionId: string) => boolean;
  readonly defaultPermission: () => PermissionPresetKey;
  readonly sandboxProvider: SandboxProvider;
  readonly sandboxDefaultMode: () => SandboxMode;
  readonly additionalWritableRoots: () => readonly string[];
  readonly dataDirReal: string;
  readonly tempPaths: Set<string>;
  /** The store's one identity read: conversation id → public id (`session-<uuid>`). */
  readonly sessionUuidFor: (conversationId: ConversationId) => string;
  readonly report: (error: unknown) => void;
}

/** One submit's request: the conversation the binder resolved and the call's own Chord context. */
export interface SessionCheckoutRequest {
  readonly conversationId: ConversationId;
  readonly context: ToolContext;
  /** False checks only the existing in-flight guard; direct factory callers default to true. */
  readonly checkout?: boolean;
}

/** The built service `HostServices` carries; `host.ts` constructs it once. */
export type SessionCheckout = (request: SessionCheckoutRequest) => Promise<void>;

export function createSessionCheckout(deps: SessionCheckoutDeps): SessionCheckout;
```

The factory imports `boundRoot` from `@durable-agents/host-session` and `readWorkingDirectory` /
`writeWorkingDirectory` from `@durable-agents/host-tools` directly. The factory tests use a
 test-local real Pi harness and memory storage, real view-cache/presentation readers and a temporary
 git repository; `openTestHost` returns only the public `Host` and is the end-to-end fixture, not
 a source of production internals (M9-5). `deps.context` is the host's open context;
 `request.context` is the submit call's, and only the latter reaches the approval wait and git signal.

The composition root assembles the explicit dependency seam (14 members in the final interface;
the review called it the 16-dep seam) because it alone owns the runtime,
identity, live settings, broker and confinement lifetime; the admission neither opens another host
nor discovers those providers, and the explicit seam makes failure tests local (M9-12).

Order:

1. **Guard.** The factory keeps its own `Set<string>` of conversations with an admission in flight
   (closure state, not a dep). A conversation already in it refuses `CHECKOUT_IN_PROGRESS` before any
   read; `checkout: false` returns when the guard is clear. A requested creation's whole operation
   runs in a `try` whose `finally` removes it. The set is per process and
   dies with the factory; no separate disposer is needed. A restarted host starts with an empty set;
   the durable directory record plus step 6 is what the restarted host sees.
2. Load the conversation (`runtime.conversation(request.conversationId, deps.context)`) and its public
   id (`sessionUuidFor(conversation.id)`). The identity check is `isSubagent(String(conversation.id))`:
   a delegated child refuses `CHECKOUT_NOT_TOP_LEVEL`. The public id's shape is not read.
3. Resolve the preset and the decision: `preset = (await readSessionMutation(() =>
   readPermission(runtime, conversation.id, deps.context), deps.defaultPermission)).preset`, then
   `deps.permission({ preset, isSubagent: false })`. `refuse("read-only")` is `CHECKOUT_READ_ONLY`;
   `refuse("subagent")` is the defensive (unreachable) `CHECKOUT_NOT_TOP_LEVEL`; `ask` is the card
   step below; `allow` proceeds.
4. Read the committed transcript (`presentation.readTranscript(conversation)`); a committed entry
   refuses `CHECKOUT_NOT_FIRST_TURN` naming its kind.
5. Read the root (`boundRoot(runtime, conversation.id, deps.context)`); no root refuses
   `WORKTREE_NO_WORKSPACE`. The primitive re-checks the root, the ref and the name when it runs.
6. Generate the name. The recorded directory (`readWorkingDirectory(runtime, conversation.id,
   deps.context)`) decides: the expected own path continues to the journal; any other path refuses
   `CHECKOUT_ALREADY_SET`; an absent record lets the primitive refuse `WORKTREE_EXISTS` when the
   branch or path is taken. Every check here is a read, so it precedes the card.
7. Under `ask`, resolve `HEAD` once with `runGit(["rev-parse", "--verify", "--end-of-options",
   "HEAD^{commit}"], root)` — the plain read lane at the fixed root, no writes — before the card; a
   failure refuses `WORKTREE_UNRESOLVED` naming `HEAD`, so the card never asks for a creation that
   cannot resolve. The primitive re-checks after allocation.
8. Under `ask`, `requestHostApproval` (§The approval request); denial throws `CHECKOUT_NOT_APPROVED`.
   Under `auto`, skip. Build the environment exactly as `apps/backend/src/goal-gate.ts` builds a
   host-initiated command's:

   ```ts
   const policy = {
     mode: deps.sandboxDefaultMode(),
     workspaceRoot: root,
     additionalWritableRoots: deps.additionalWritableRoots(),
   };
   const env = confinedEnv(root, {
     deny: [deps.dataDirReal],
     onTempPath: (path) => deps.tempPaths.add(path),
     sandbox: { provider: deps.sandboxProvider, policy },
   });
   ```

   This is the second host-command site that builds the `goal-gate` environment; a third is the
   trigger to extract it. A composed provider whose environment is not sandbox-aware
   (`isSandboxAwareEnv`) is a reported host fault that refuses `WORKTREE_COMMAND_FAILED` with
   `retained: false` before any git process. Then `createGitWorktree(root, { name,
   context: request.context, env, signal: request.context.abortSignal })`; its `err` arm converts to
   `SessionCheckoutError` with `retained` and `diagnostic` kept.
After the approval wait, repeat the preset, committed-entry and recorded-directory checks before
allocating: an approval never authorizes mutation against facts that changed while it waited
(Decision 25). Both submit paths consult the guard, so an ordinary competing send refuses too.

9. If `request.context.abortSignal` is aborted, refuse `WORKTREE_COMMAND_FAILED` with `retained: true`
   and the diagnostic "submit cancelled"; the checkout remains and the directory is not written.
   Otherwise write `da.working-directory` (`writeWorkingDirectory(runtime, conversation.id,
   checkoutPath, deps.context)`). A failure throws `CHECKOUT_DIRECTORY_FAILED` with `field: "path"`,
   the checkout path, `retained: true` and the diagnostic; the checkout, the pool `.gitignore` it
   caused and its `tempPaths` entry remain. The next submit finds no recorded directory and the
   primitive refuses `WORKTREE_EXISTS`; nothing is adopted.
10. The binder then calls the existing journal/submit path. A creation refusal never reaches it.

### The approval request

No tool call exists, so the tool layer's `requestApproval`
(`packages/host-tools/src/approval-sequence.ts`) is not reused: it needs a `ToolExecutionApi` for the
conversation id and it parks the run by writing `da.session-status` `interrupted` and then `running`,
and this admission runs before any run exists. The factory owns one small helper instead.

```ts
/** The broker plus the app's wait helper; the host builds both once. */
interface HostApprovalDeps {
  readonly decisions: InteractionBroker;
  readonly waitForDecision: WaitForDecision;
}

/** One non-tool approval: the shipped summary, the session as the call identity, no status park. */
interface HostApprovalRequest {
  readonly sessionId: ConversationId;      // String(conversation.id), the broker's key
  readonly toolName: "create_worktree";    // the card's label
  readonly callId: string;                 // String(conversation.id): no tool call exists
  readonly summary: string;                // approvalSummary("create_worktree", { name, from: "HEAD" })
  readonly context: ToolContext;           // the submit call's context
}
```

`requestHostApproval(approvals, request)` and its two approval-only interfaces are module-private in
`session-checkout.ts`, not new exports; only the checkout service seam has consumers outside the module. It registers the request, publishes the current view, waits, and forgets the
request on every exit; the plan's §The host approval sequence holds the steps and each failure
outcome. `writeSessionStatus` is **not** called: no run exists to park, and an `interrupted` status
would claim a run that never started. This admission is the one `addApproval` caller that writes no
status; `packages/host-interaction/src/definition.ts`'s contract and
`packages/host-tools/src/approval-sequence.ts`'s copy gain the exception below.

The helper's contract: it returns `"approve"` or throws `SessionCheckoutError`. An `addApproval`
throw is a host fault (a plain error, not a `SessionCheckoutError`); a `publish` throw is reported
through `deps.report` and is the same host fault; a `waitForDecision` abort is rethrown and the binder
leaves the outbox entry; a `"deny"` throws `CHECKOUT_NOT_APPROVED` with the denial's words in
`denial`. The `finally` forgets the request and runs the settle publish before the git add; no second
approval card replaces the decision or the refusal. The card's lifetime is the wait, not the git
step.
`approval-sequence.ts`'s "one sequence" text name the exception, and `docs/architecture.md`'s
waiting-decision rule says "a live call or tool task" rather than "a tool task". The rail therefore
keeps its absent status (`chat-session-status.tsx` draws nothing for absent) and the session row
raises no waiting watermark (`session-list-watermark.ts` keys on `interrupted`); the composer seat's
`ChatApprovalCard` — elected over the input row from `SessionView.approval` — is the one waiting
surface. It shows `create_worktree` and the summary with Approve and Deny.

`waitForDecision` is `apps/backend/src/decision-wait.ts`'s `awaitWithContext`, the same wrapper
`openToolSurface` injects, called with the submit call's context, so a page close or a reload rejects
the wait. The wait has **no deadline**: nothing writes `da.session-status`, so the only exit is the
answer or the call's cancellation. A reload cancels the creation: the card is live only while the
submit call is, the approval request is forgotten before the git process runs (so the approve path
does not leave a card over the add), and the reloaded page shows the outbox entry with Retry, not a
card. The broker queues approvals per session and draws the head; the in-flight guard refuses a
second checkout admission before it can register a second card, and a tool approval already queued
for the session is drawn first.

`ApprovalRequestInput` is `{ sessionId, toolName, callId, summary }` and the card reads only
`toolName` and `summary` (`packages/client-chat/src/ui/chat-approval-card.tsx`); nothing on the page
joins `callId` to a transcript row. The broker carries this request unchanged, so there is no
fallback copy. Denial returns `CHECKOUT_NOT_APPROVED` carrying the broker's `feedback` as `denial`
when a client sent any; the shipped card sends none.

### The refusal vocabulary

`packages/host-workspace/src/git.ts` owns the primitive union and the class. Its five primitive codes
are the shipped `WorktreeErrorCode`; the factory adds seven of its own:

```ts
/** The primitive's shipped vocabulary, unchanged. */
export type WorktreeErrorCode =
  | "WORKTREE_NO_WORKSPACE"
  | "WORKTREE_INVALID_INPUT"
  | "WORKTREE_EXISTS"
  | "WORKTREE_UNRESOLVED"
  | "WORKTREE_COMMAND_FAILED";

/** The admission's own codes; every one is thrown by `open/session-checkout.ts`. */
export type SessionCheckoutCode =
  | "CHECKOUT_NOT_TOP_LEVEL"
  | "CHECKOUT_READ_ONLY"
  | "CHECKOUT_NOT_FIRST_TURN"
  | "CHECKOUT_ALREADY_SET"
  | "CHECKOUT_DIRECTORY_FAILED"
  | "CHECKOUT_NOT_APPROVED"
  | "CHECKOUT_IN_PROGRESS";

export type SessionCheckoutErrorCode = WorktreeErrorCode | SessionCheckoutCode;

/**
 * One creation refusal. `field` names the input or fact at fault; the payload slots carry what a
 * sentence cannot: the preset, the first entry's kind and the denial's words.
 */
export class SessionCheckoutError extends Error {
  readonly code: SessionCheckoutErrorCode;
  readonly field?: "session" | "name" | "from" | "root" | "path" | "preset" | "entry";
  readonly path?: string;
  readonly preset?: PermissionPresetKey;
  readonly entryKind?: string;
  readonly denial?: string;
  readonly retained?: boolean;
  readonly diagnostic?: string;

  constructor(
    code: SessionCheckoutErrorCode,
    message: string,
    payload: {
      field?: "session" | "name" | "from" | "root" | "path" | "preset" | "entry";
      path?: string;
      preset?: PermissionPresetKey;
      entryKind?: string;
      denial?: string;
      retained?: boolean;
      diagnostic?: string;
    } = {},
  ) {
    super(message);
    this.name = "SessionCheckoutError";
    this.code = code;
    this.field = payload.field;
    this.path = payload.path;
    this.preset = payload.preset;
    this.entryKind = payload.entryKind;
    this.denial = payload.denial;
    this.retained = payload.retained;
    this.diagnostic = payload.diagnostic;
  }
}
```

The class lives in `host-workspace` because both the thrower (the backend) and the mapper (the
gateway) import it, and `host-workspace` is the lowest package both depend on; the union is
`WorktreeErrorCode | SessionCheckoutCode`. The gateway's `errors.ts` imports the class from that
export; `packages/host-gateway/src/index.ts` needs no edit, and `gateway.ts`'s `submit` already
funnels every failure through `invalidSessionError`.

`createGitWorktree` returns `Result<WorktreeResult, WorktreeError>`. The factory converts the `err` arm
into `SessionCheckoutError` before the gateway can see it, keeping the primitive's `code`, `field`,
`path`, `retained` and `diagnostic`; a thrown value from the primitive is a host fault, not a checkout
refusal. For a converted primitive `err`, the factory constructs the `SessionCheckoutError` with the
same code and the reader sentence from the table below; the primitive's model-facing message is not
carried. The factory's own `message` is the reader sentence for its codes as well.

| Code | Trigger | `field` | Payload | The host sentence states |
| --- | --- | --- | --- | --- |
| `WORKTREE_NO_WORKSPACE` | no bound root | `root` | — | the session has no workspace |
| `WORKTREE_INVALID_INPUT` | the primitive's name or `from` grammar (unreachable here: the name is generated and `from` is `HEAD`) | `name` / `from` | — | the invalid value |
| `WORKTREE_EXISTS` | the branch or the destination is taken | `path` (destination) or `name` (branch) | `path` (destination only) | the branch or path, plus the removal commands |
| `WORKTREE_UNRESOLVED` | not a work tree, not the repository root, or `HEAD` resolves to no commit | `root` / `from` | — | the root or the ref |
| `WORKTREE_COMMAND_FAILED` | git failed, or the add was aborted | `path` | `retained`, `diagnostic` | the git diagnostic |
| `CHECKOUT_NOT_TOP_LEVEL` | the session header says `origin: "subagent"` | `session` | — | the session |
| `CHECKOUT_READ_ONLY` | the preset is `read-only` | `preset` | `preset` | the preset |
| `CHECKOUT_NOT_FIRST_TURN` | a committed entry exists | `entry` | `entryKind` (e.g. `pi.user`) | the entry's kind |
| `CHECKOUT_ALREADY_SET` | `da.working-directory` names another directory | `session` | `path` | that directory |
| `CHECKOUT_DIRECTORY_FAILED` | the checkout exists but `da.working-directory` did not commit | `path` | `path`, `retained`, `diagnostic` | the checkout path and the removal commands |
| `CHECKOUT_NOT_APPROVED` | the reader denied | `session` | `denial` (the broker's `feedback`, when sent) | the denial |
| `CHECKOUT_IN_PROGRESS` | another admission for the conversation is running | `session` | — | the session and that the first submit is still running |

The seven factory sentences, carried by the gateway and pinned by the tests; the page renders the
host sentence and falls back to `Could not create the worktree.` when the cause is not a
`SessionCheckoutError`:

- `CHECKOUT_NOT_TOP_LEVEL` — `Cannot create a worktree: this is a subagent session, and only a
  top-level session can own a checkout.`
- `CHECKOUT_READ_ONLY` — `Cannot create a worktree: the session permission preset is "read-only".`
- `CHECKOUT_NOT_FIRST_TURN` — `Cannot create a worktree: the session already has a committed entry
  ("<entryKind>").`
- `CHECKOUT_ALREADY_SET` — `Cannot create a worktree: the session's effective directory is already
  "<path>", not this session's generated checkout.`
- `CHECKOUT_DIRECTORY_FAILED` — `Cannot create a worktree: the checkout is at "<path>", but the
  session directory could not be recorded. Remove it with git worktree remove and git branch -D.`
- `CHECKOUT_NOT_APPROVED` — `Cannot create a worktree: the reader did not approve the new checkout.`
- `CHECKOUT_IN_PROGRESS` — `Cannot create a worktree: another submit is still creating this session's
  checkout.`

The five reader sentences for the primitive codes, mapped in the same table:

- `WORKTREE_NO_WORKSPACE` — `Cannot create a worktree: this session has no workspace.`
- `WORKTREE_INVALID_INPUT` — `Cannot create a worktree: the branch name is not valid.` (unreachable)
- `WORKTREE_EXISTS` — `Cannot create a worktree: the branch or path "<value>" already exists. Remove
  it with git worktree remove and git branch -D, or choose another session.`
- `WORKTREE_UNRESOLVED` — `Cannot create a worktree: this workspace is not a repository root, or HEAD
  has no commit.`
- `WORKTREE_COMMAND_FAILED` — `Cannot create a worktree: git failed: <diagnostic>.` (a missing
  diagnostic falls back to `git failed.`)

`refusal(code, message)` stays two-argument: the gateway maps `SessionCheckoutError` to a
`PluginError` carrying the code and the host sentence, and the structured payload stays on the host
side for the log and the tests. No `details` argument and no Chord signature probe are added.

### Copy

- **Pill, current:** the branch; title `Current branch: <branch>`.
- **Pill, detached:** `Detached HEAD`; title `HEAD is detached`.
- **Pill, unborn:** the branch; title `This branch has no commit yet`.
- **Checkbox:** `New worktree`; title `Create this session's branch and checkout when you send the
  first message. This checkout is kept until you remove it with git worktree remove and git branch -D.`
  The removal copy is those two commands; the checkbox title and the two sentences that name a removal
  (`WORKTREE_EXISTS`, `CHECKOUT_DIRECTORY_FAILED`) are its only owners and use it verbatim.
- **Disabled:** `This workspace is inside a repository but is not its root.`, `The branch has no
  commit yet.`, `A read-only session cannot create a worktree.`
- **Approval, ask:** the card shows `create_worktree` and `Create branch <name> from HEAD`; Approve and
  Deny only. No status sentence: the rail states no run.
- **Approval, denied:** `CHECKOUT_NOT_APPROVED`; the composer's error line shows the host sentence. The
  shipped card sends no denial words.
- **Creation refusal:** the host sentence; fallback `Could not create the worktree.`
- **Outbox, after a reload:** `Not sent — no host receipt has arrived for <message>.` with Retry;
  the receipt retires it, and a retry the host already admitted returns the same submission instead
  of sending again. The former `never reached the host` clause is not valid evidence of non-admission.
- **Success:** no toast; the `· worktree` suffix is the only confirmation.

### The web seam

`useSessionWorktree({ view, row })` is view-only: it derives `offer`, owns `checked`, and returns both
plus `setChecked`. It does not call the host and has no `ensure`. `row` is the listed `SessionSummary`
for `view.sessionId`; the route selects it from `useClient().sessions` and passes `undefined` while the
list is not listed or the view is `EMPTY_SESSION_VIEW` (`sessionId: ""`). The checked state is that
hook's own React state in the session route: it outlives a command (`/plan`, `/compact` and `/goal`
clear only the composer draft) and dies with the route on navigation or reload. The hook resets it
whenever `offer.kind` leaves `ready`, so a view that loses a fact cannot carry a checked intent. It is
never carried across session creation — the workspace row's new-session action creates the session and
navigates before any hero exists — so an intent can only apply to the session it was ticked in.

`useSessionSubmit` gains a `checkout?: boolean` option and a request-id parameter.
`sendPrompt(text, files, beforeSend?, checkout = false, requestId = crypto.randomUUID())` passes
`checkout` into the `session.submit({ … checkout: true … })` argument object and journals under
`requestId`; the route passes `checkout: worktree.checked` (the hook returns it `false` unless the
offer is ready), and `onSubmit` passes `checkout && view.blank`; `onResumeParked` omits it;
`onRetryOutbox` passes `entry.requestId` and `undefined` for `checkout`; a retry never creates.
`/plan`, `/compact` and `/goal` are intercepted in `onSubmit` before `sendPrompt`, so they create
nothing and keep the checked state; the next ordinary submit carries the flag. A creation refusal
arrives as a failed `callSession` (`{ status: "failed", cause }`): the gateway's `PluginError` carries
the code and the host sentence, `errorMessage` puts it on the composer's error line, the outbox marks
the entry failed and the draft returns. The host journal never held the message.

The route seats `heroAccessory` in `ChatPanel`'s `chrome` object — the same slot the blank index page
uses for its workspace row, so both render only while `chat-composer-stack.tsx` is in the hero phase.
The route calls `useSessionWorktree({ view, row })`, passes `checkout: worktree.checked` to
`useSessionSubmit`, and passes `view.submission` to `useComposerOutbox`; the hook's effect retires the
pending entry on a matching `requestId`. `client.tsx` is unchanged: the connection wrapper is generic
over the wire `Session`, so the new argument needs no app-seam edit.

`ChatWorktreeOption` renders the pill and checkbox; no menu. It has the checkbox `name`/`id` and the
disabled reason on the row, with `data-worktree-offer` and `data-worktree-checked` for the tests. The
sheet uses `--da-*` tokens.

### Gating matrix

| State | Hero offer | Checkbox | Host |
| --- | --- | --- | --- |
| no listed row | absent | absent | no call is made |
| not `blank` | absent | absent | `CHECKOUT_NOT_FIRST_TURN` |
| `row.origin: "subagent"` | absent | absent | `CHECKOUT_NOT_TOP_LEVEL` |
| `repository` absent or `false` | absent | absent | `WORKTREE_UNRESOLVED` |
| `gitError` present | absent | absent | the page sends no flag |
| `workspaceIsRoot` absent | absent | absent | the page sends no flag |
| `workspaceIsRoot: false` | branch | disabled, subdirectory | `WORKTREE_UNRESOLVED` |
| `head: "unborn"` | branch | disabled, no commit | `WORKTREE_UNRESOLVED` |
| `head` absent with `repository: true` | absent | absent | the page sends no flag |
| `head: "detached"` | `Detached HEAD` | enabled | creates from `HEAD` |
| preset absent | absent | absent | the page sends no flag |
| `read-only` | branch | disabled, read-only | `CHECKOUT_READ_ONLY` |
| ready, `auto` | branch | enabled | creates |
| ready, `ask` | branch | enabled; card on submit | creates after approval |
| approval waiting | unchanged | unchanged | card; a reload aborts and forgets |
| another admission in flight | unchanged | unchanged | `CHECKOUT_IN_PROGRESS` |
| command only (`/plan`, `/compact`, `/goal`) | unchanged | unchanged | none: no submit |
| checkout present | absent | absent | own path continues; another refuses `CHECKOUT_ALREADY_SET` |
| another recorded directory | absent if a member checkout, else enabled | absent or enabled | `CHECKOUT_ALREADY_SET` |

The host order is guard → subagent → preset → committed entry → root → recorded directory → unborn →
approval → git. The page mirrors it as far as its facts allow; the host is final.

### Non-Functional Requirements

- **Scope and maintenance cost (M9-7).** The three summary facts, submission receipt and shared
  permission decision span contracts, host-workspace, host-tools, host-session, host-session-view,
  gateway, backend and web; this is a cross-stack change, not a checkbox-only S–M change. The
  summary lane adds no process, the cold receipt seed scans at most 20 records per open, and warm
  frames read the memo; the cost is the coordinated schema, copy, cache and retirement tests, not
  another durable document or browser read.
- **Security and confinement.** Creation uses the host-composed `confinedEnv` with the deployment
  sandbox mode, the live writable roots and the data directory denied. The sandbox root is the fixed
  workspace root; the checkout is under it, so it is writable. The `read-only` preset is checked
  before git; a read-only *sandbox mode* can still fail the add as `WORKTREE_COMMAND_FAILED`. The two
  are different facts and the copy uses "preset" for the first and "sandbox" for the second. The
  primitive already refuses a symlinked or non-directory pool and requires the `*` ignore; a hostile
  `.gitattributes` filter or a pre-seeded pool checkout remains an accepted residual with the trigger
  stated in §Risks and Mitigations, not a guarantee of the confinement layer.
- **Performance.** The hero adds no host read of its own; it uses the shipped summary, whose lane
  keeps its count: three commands typically and four at most, each bounded by `runGit`'s 4 s and
  8 MiB defaults. The branch label and the unborn/detached state ride the `git status` invocation's
  `--branch` trailer, and the one new `git rev-parse --show-toplevel` replaces the summary's removed
  `git rev-parse --abbrev-ref HEAD` — one command swapped, none added. Creation is one git process
  plus one document commit, bounded by the 300-second add; a local add is normally under a second, and
  300 s is the worst-case bound, not the expected latency. The submit waits; a page close aborts both
  the approval wait and the add (the call's signal). The outbox entry is durable until the receipt; it
  adds no host read.
- **Prompt context order.** The first turn's prompt contexts are composed before the admission writes
  `da.working-directory`, so the agent-instructions and workspace contexts describe the fixed root;
  the submit's own tool calls run with the checkout as cwd. The admission writes no
  `DirectoryChange` notice (Decision 8), so the model sees the effective directory through the wrap,
  not through a notice row.
- **Compatibility.** The wire `submit` args object gains an optional boolean, and the host's two
  submit methods gain a trailing one; `GitSummaryView` gains three optional fields;
  `SessionView.submission` is a new optional sub-object. `branch` keeps the detached `HEAD` label and
  now states the unborn name; the detached hero renders `head`, the unborn hero renders `branch`.
  `da.working-directory` keeps its shape and `fork: "current"`.

## Alternatives Considered

### Alternative A: Stage the blank New Session page
Rejected: the blank page becomes two-step and the composer's session reads need a no-session path.

### Alternative B: Create when the checkbox is ticked
Rejected: abandoned sessions leave branches; unticking cannot undo.

### Alternative C: Leave creation to `create_worktree`
Rejected: the first turn runs at the root; the model must choose.

### Alternative D: A separate `Session.createCheckout` call
Rejected: a second wire method cannot put creation before the journal and cannot carry the outbox
receipt in the same call; the page would own a sequence the host already has.

### Alternative E: Set the session cwd to the checkout
Rejected: the cwd is the jail/sandbox/registry binding.

### Alternative F: A `da.checkout` document or a second chip
Rejected: duplicates the observed field/chip.

### Alternative G: A dedicated `gitBranches` read
Rejected: a second branch reader; `GitSummaryView` carries the three facts.

### Alternative H: A durable worktree request
Rejected: a new document and a held first message; the submit carries the intent, and the outbox
entry is the only durable holder of the words.

### Alternative I: A user-entered branch name
Rejected: a validation surface; the primitive owns the grammar.

### Alternative J: A readable `<workspace>-<8 hex>` name
Rejected: sanitization and length rules; the session-derived name was chosen.

### Alternative K: A new host service or feed
Rejected: the existing `Session` remote carries the submit.

### Alternative L: Allow the operation under `read-only`
Rejected: the preset is the user's safety choice.

### Alternative M: General cleanup or a discard verb
Rejected: destructive and outside the shipped cleanup rule; a failed turn keeps the checkout and the
reader removes it with `git worktree remove` and `git branch -D`.

### Alternative N: Put the control on the index page or header
Rejected: the empty hero is the new-session surface.

### Alternative O: No approval card under `ask`
Rejected: a repository write with no approval; the shipped tool would ask.

### Alternative P: A fork-specific rule
Not changed: the shipped `da.working-directory` fork stays `current`; this feature does not change it.

### Alternative Q: Adopt the checkout when the directory commit failed
Rejected: the shipped tool already refuses with the checkout path, and adoption needs a four-part
predicate, a pool parse and a 32-bit collision that can enter a foreign checkout. The reader removes
the checkout instead.

### Alternative R: A durable approval that survives a reload
Rejected: the broker's contract makes a pending wait call-bound, and persisting it needs a new durable
document and a re-present path. A reload cancels the creation; the outbox keeps the words.

### Alternative S: Read the hero facts with a separate host read
Rejected for this revision: per-fact optional fields keep one command lane and the chip's failure
path; a separate read would add a cached field and a second git lane.

### Alternative T: Show the pool count in the checkbox title
Rejected: the hero would gain a host read it otherwise does not have; the roadmap residual names the
limitation and its trigger.

### Alternative U: Make the admission a second wire call with an early receipt
Rejected: it restores the page-owned sequence and the second round trip, and its "receipt" would be a
client acknowledgement rather than a host fact. The receipt is the durable submission record the host
publishes in the view.

### Alternative V: A `SessionSummary` receipt
Rejected: the summary is the rail's read; the receipt is a `SessionView` fact for the open session, and
a summary field would add a second subscription for the same fact.

### Alternative W: A bounded approval wait
Rejected: a deadline cancels a creation the reader may still approve, and the status-free design has no
surface to say the wait expired. The call's own cancellation is the only bound.

## Detailed Implementation Plan

### The offer function

`useSessionWorktree`'s one predicate; the page never derives a host state from an absent field:

```ts
type Offer =
  | { kind: "absent" }
  | { kind: "disabled"; reason: string }
  | { kind: "ready" };

const offer: Offer =
  row === undefined ||
  !view.blank ||
  view.checkout !== undefined ||
  view.gitError !== undefined ||
  row.origin === "subagent" ||
  view.git?.repository !== true ||
  view.git.head === undefined ||
  view.permission?.preset === undefined
    ? { kind: "absent" }
    : view.git.workspaceIsRoot === undefined
      ? { kind: "absent" }
      : view.git.workspaceIsRoot === false
        ? { kind: "disabled", reason: "This workspace is inside a repository but is not its root." }
        : view.git.head === "unborn"
          ? { kind: "disabled", reason: "The branch has no commit yet." }
          : view.permission.preset === "read-only"
            ? { kind: "disabled", reason: "A read-only session cannot create a worktree." }
            : { kind: "ready" };
```

The hook returns `{ offer, checked: offer.kind === "ready" && checked, setChecked }` and resets
`checked` with a guarded render adjustment when `offer.kind !== "ready"`, following the repository's
React state rule without a synchronous set-state effect. The selection is also keyed to the view's
session id: Router may reuse the route component across ready-to-ready session navigation, which
must never carry the previous session's intent.

The scheme's one limitation is the repository root. The checkout is placed at the read root's
`.agents/worktrees/`, so a workspace opened at a repository subdirectory is offered `disabled`
(`workspaceIsRoot: false`) and cannot use the control; in a monorepo the pool lives at the repository
root rather than the package the reader opened. Both are named in the copy, not silently handled.

### The host approval sequence

`requestHostApproval` runs the broker's own primitives, with one stated outcome per exit:

1. `decisions.addApproval({ sessionId: String(conversation.id), toolName: "create_worktree",
   callId: String(conversation.id), summary: approvalSummary("create_worktree", { name, from: "HEAD" }) })`.
   A throw here is a host fault before any card exists; no registration is left to forget.
2. Enter one `try` whose `finally` forgets the request and runs a best-effort
   `decisions.publish(sessionId)` reported through `deps.report`:
   - `await decisions.publish(sessionId)` — the request is not a commit, so re-presenting is what
     shows the card. A throw is a host fault: it is reported and refuses the creation before any git
     process.
   - `await approvals.waitForDecision(approval.wait, request.context)`. A rejected wait (a page close
     or a reload) rethrows the abort; a settled wait answers approve or deny.
3. The `finally` is the one forget point; the settle publish never replaces the decision or the
   refusal. The card is gone before the git add starts, which is intended: the approval is a decision
   about the creation, not a waiting surface for it.

### The gateway refusal mapping

`invalidSessionError` gains one arm at the top of its own body, before its fall-through (not before
`withHostWords`'s `Workspace*` block, which calls it); `refusal(code, message)` is the shipped
 two-argument helper and no payload crosses:

```ts
if (error instanceof SessionCheckoutError) {
  throw refusal(error.code, error.message);
}
```

The structured fields (`field`, `path`, `preset`, `entryKind`, `denial`, `retained`, `diagnostic`)
stay on the error for the host log and the backend tests.

### Phase A — contracts, tools, view facts and gateway copy

| File | Change |
| --- | --- |
| `packages/contracts/src/workspace.ts` | Add optional `repository`, `workspaceIsRoot`, `head` to `GitSummaryView`/schema; `head` is `attached | detached | unborn`; document `branch` as the observed label (`"HEAD"` when detached, the unborn name when unborn). |
| `packages/contracts/src/session/index.ts` | Extract `CheckoutViewSchema` for `SessionView.checkout`; replace the inline `Type.Object({ path, branch })` in `SessionViewSchema` with it; add optional `submission` (`Type.Optional(Type.Object({ requestId: Type.String(), submissionId: Type.String() }))`). |
| `packages/contracts/src/wire/index.ts` | Add optional `checkout` to the existing `submit` args object only; `submitSession` is a host method, not a wire member. |
| `packages/contracts/src/index.ts` | Export `CheckoutViewSchema` and `GitSummaryViewSchema` from the barrel (`GitSummaryViewSchema` already exists in `workspace.ts`; the export is the change). |
| `packages/contracts/src/workspace.test.ts` | **Create.** Pin the three optional facts, `repository: false` versus absent, the detached/unborn `branch` labels, and the per-fact failure precedence. |
| `packages/contracts/src/session/index.test.ts` | Pin `CheckoutViewSchema`, the `submission` schema, and the optional submit arg. |
| `packages/host-workspace/src/git.ts` | Add `--branch` to the status read and parse `# branch.oid (initial)`, `# branch.head (detached)` with its `# branch.oid <sha>`, and `# branch.head <value>`; drop the summary's `git rev-parse --abbrev-ref HEAD` read (keep `readGitBranch`'s own command); compute `workspaceIsRoot` by comparing `git rev-parse --show-toplevel` with the read root via `canonicalBestEffort`; a failed toplevel read leaves `workspaceIsRoot` absent; only the status read's `notRepository` is `repository: false`, `spawnFailed` is `gitError: "git is unavailable"`, every other status/trailer failure is `gitError`; define `WorktreeErrorCode`, `SessionCheckoutCode`, `SessionCheckoutErrorCode` and `SessionCheckoutError`. |
| `packages/host-workspace/src/index.ts` | Re-export `SessionCheckoutError`/`SessionCheckoutErrorCode`/`SessionCheckoutCode`/`WorktreeErrorCode`; `readGitBranch` stays exported for `presentation.ts`. |
| `packages/host-workspace/src/git.test.ts` | Pin the trailer's three `head` states (including the detached `# branch.oid` record), `branch` for attached/detached/unborn, `workspaceIsRoot` true for a repository root and for a pool checkout, false for a subdirectory, absent when `--show-toplevel` fails, `repository` false versus absent, the `spawnFailed` arm, and `readGitBranch` unchanged. |
| `packages/host-gateway/src/port.ts` | Add the trailing `checkout?: boolean` to `submitSession` (the port has no `submit`). |
| `packages/host-gateway/src/copy.ts` | Copy `repository`, `workspaceIsRoot` and `head` beside `branch` in the `git` field; copy `SessionView.submission` whole. |
| `packages/host-gateway/src/copy.test.ts` | Pin the three fields, `repository: false` versus absent, the absent `git`, and the present/absent `submission` (including an `emptyView` fixture without it). |
| `packages/host-tools/src/permission.ts` | Add `SessionMutationDecision`, `SessionMutationPermission`, `sessionMutationPermission({ preset, isSubagent })` and `readSessionMutation(read, defaultPreset)`; the permission gate and the admission both call them. |
| `packages/host-tools/src/permission-gate.ts` | Consume `readSessionMutation` and `sessionMutationPermission`; the gate's order is `auto → read-only → child → ask` and its `permissionOf` catch moves into the helper; behaviour unchanged, and no row claims an order pin. |

### Phase B — the host admission and the receipt

| File | Change |
| --- | --- |
| `apps/backend/src/open/session-checkout.ts` | **Create.** `SessionCheckoutDeps`/`SessionCheckoutRequest`/`SessionCheckout` and `createSessionCheckout`; the in-flight guard; the order above; `requestHostApproval`; the class constructor and one reader sentence per code; the `err` wrap keeping `retained` and `diagnostic`; `CHECKOUT_DIRECTORY_FAILED`. |
| `apps/backend/src/open/session-checkout.test.ts` | **Create.** Build the factory over a test-local real harness/memory store and real cache/presentation readers; use a fresh temporary git repository and real git for creation, with controlled sandbox/process and commit faults for failures. A real `Decisions` broker uses the call's cancellable wait; the fixture owns and disposes every harness/cache/presentation resource. `openTestHost` remains the public-surface integration fixture; no Host internals are exposed (M9-5). Cases are in the Verification Plan. |
| `apps/backend/src/host.ts` | Construct `const sessionCheckout = createSessionCheckout({ runtime: harness, context, presentation: { readTranscript: (conversation) => presentation.readTranscript(conversation) }, permission: sessionMutationPermission, approvals: { decisions, waitForDecision }, isSubagent, defaultPermission: () => hostSettings.current().general.defaultPermission, sandboxProvider, sandboxDefaultMode, additionalWritableRoots: () => hostSettings.current().sandbox.additionalWritableRoots, dataDirReal, tempPaths, sessionUuidFor: (id) => require the store's storage.sessionIdFor(id), report })` after the `presentation` binding and `resolveSessionUuid` (the latter validates a public id and is not the conversation-id lookup); import `waitForDecision` from `./decision-wait.js`; hand it to `createHostSurface`, which passes it to `bindSessionWire`. |
| `apps/backend/src/wire/session.ts` | The binder above; add `sessionCheckout` to the `HostServices` pick; the `submit` arm passes `root.id`. Pass `callerContext` unchanged: Pi 1.5.2's `ToolContext` is Chord `Context`, so there is no conversion or new cancellation owner; a real cancellable Chord context pins abort identity in the binder test (M9-6). |
| `apps/backend/src/wire/services.ts` | Add `readonly sessionCheckout: SessionCheckout` to `HostServices`. |
| `apps/backend/src/host-contract.ts` | The two signatures with `checkout` after `clientTimeZone`; no `createCheckout` method. |
| `packages/host-tools/src/types.ts`, `index.ts` | Keep the existing aliases; add type-only package-root exports for `ToolContext` and `WaitForDecision`, which previously were internal exports only. |
| `packages/host-session/src/definition.ts` | `SubmitAdmission` gains `requestId: string` on `admitting`/`queued`/`placed` and `submissionId: string` on `queued`. |
| `packages/host-session/src/submit.ts` | The `admitting`/`queued`/`placed` calls carry `requestId`; `queued` also carries `submissionId`; `refused` carries neither. |
| `packages/host-session/src/submit.test.ts` | **Modify.** The `SubmitAdmission` fake gains `requestId` on `admitting`/`queued`/`placed` and `submissionId` on `queued`; the `refused` arm carries neither. |
| `packages/host-session-view/src/present.ts` | Project `facts.submission` into `SessionView.submission` (the `PresenterExtras` → `SessionView` splice; `extrasFor` only merges). |
| `apps/backend/src/view/cache.ts` | Own the receipt fact: store `{ requestId, submissionId }` in `noteSubmitAdmission` (`cache.ts:670-680`) on `queued`/`placed`, clear it on `admitting` only when the admission's `requestId` matches the stored receipt, seed it once per open with `deps.storage.scanSubmissions({ conversationId, order: "descending" }, 20, undefined, deps.context)` filtered to the first `input` record with a `requestId` in any admitted input status (Decision 24) (`rememberSubmission`), and expose it in `CachedViewFacts`/`facts()`; extend `GitFacts` with `workingDirectory`/`checkoutRoot`/`checkoutBranch` if absent (the root rule stays in `presentation.rememberGitFacts`). |
| `apps/backend/src/view/cache.test.ts` | **Create.** The seed (the latest `input` with a `requestId`; skip a newer `write` to an older input; a write-only page or admission refusal seeds nothing), the matching-only `admitting` clear (two interleaved submits), the warm-frame `facts()` read, and the memo's lifetime across the conversation entry. |
| `apps/backend/src/view/presentation.ts` | `extrasFor` reads `facts.submission` and adds it as a `PresenterExtras` member; the root rule stays in `rememberGitFacts`; no `rememberSubmission` here (the cache owns it). |
| `apps/backend/src/view/feed.ts` | `SessionFeedDeps` gains `storage`; `reloadPresentation` (`feed.ts:39-59`) scans and calls `cache.rememberSubmission`; the four frame sites keep `storedCwd(...)`; `feed.ts:164-165` remembers the git facts and refreshes before `present`, so the first frame that renders the offer carries the facts of the root the offer names; the receipt needs no `emit` change because `facts()` reads the memo. |
| `apps/backend/src/goal-gate.ts` | No change: it is the copied environment source; its `GatewayHost` fake in `gateway.test.ts` carries the new trailing argument. |
| `apps/backend/src/host-workspace.test.ts` | End-to-end submit with `checkout: true`; assert the branch, path, document, receipt and frame; a refused creation leaves no journal; a reload before the receipt leaves the outbox entry. |
| `apps/backend/src/wire/session.test.ts` | The binder fake records `checkout:<id>` and `submit:<id>` into one array; add the `sessionCheckout` member (typed fake; the existing cast stays a test cast); assert the order. |
| `apps/backend/src/open/README.md`, `wire/README.md`, `view/README.md` | Name the admission, the binder order, the receipt projection and the fixed-cwd read sites. |

Phase B's order: the types (`types.ts`, `definition.ts`) → `submit.ts` → the view (`cache.ts` →
`present.ts` → `presentation.ts` → `feed.ts`) → `open/session-checkout.ts` → `host.ts` → `wire/` →
the tests. The permission helper is Phase A's, so the admission's import compiles.

The plan cross-references, rather than restates, the feature range's three tables: the operation's
steps 1–9 are §The creation operation (guard, directory compare, approval, sandbox, HEAD, worktree,
directory write, branch record); the per-code sentence/field/payload table is §The refusal
vocabulary; the approval's steps and exits are §The host approval sequence and its contract
paragraph. The primitive-`err` conversion and the pre-card `HEAD` failure mapping are those
sections' rules, and the plan adds no second copy.

### Phase C — the gateway

| File | Change |
| --- | --- |
| `packages/host-gateway/src/gateway.ts` | Destructure `checkout` in the `submit` member and pass it as the trailing `runtime.submitSession` argument; no new members. |
| `packages/host-gateway/src/errors.ts` | One `invalidSessionError` arm at the top of its body for `SessionCheckoutError`; `refusal` stays two-argument; no `details` payload and no Chord signature probe. |
| `apps/backend/src/gateway.test.ts` | A submit with `checkout: true` creates before the journal; a read-only/deny is a plugin refusal; one wrapped `WORKTREE_*` and each reachable `CHECKOUT_*` crosses with its sentence; the seeded `WORKTREE_EXISTS` case. |
| `packages/host-gateway/src/README.md` | **Modify.** Note the submit flag, the receipt copy and the one-arm `SessionCheckoutError` refusal. |

`packages/host-gateway/src/index.ts` needs no edit: the class is imported from the host-workspace
export, and `host-workspace` is already a gateway dependency.

### Phase D — the web surface

| File | Change |
| --- | --- |
| `apps/web/app/features/ai/hooks/use-session-worktree.ts` | **Create.** `(view, row)` → `{ offer, checked, setChecked }`; reset `checked` when the offer leaves `ready`; no host call. |
| `apps/web/app/features/ai/hooks/use-session-worktree.test.ts` | **Create.** Every predicate branch by name: ready (attached and detached), disabled (subdirectory, unborn, read-only), absent (no row, not blank, checkout present, `origin: "subagent"`, `repository` false/absent, `gitError`, `head` absent, `workspaceIsRoot` absent, preset absent). |
| `apps/web/app/features/ai/ui/chat-worktree-option.tsx` | **Create.** Pill + checkbox; no menu; `name`/`id`; disabled reason; `data-worktree-offer`/`data-worktree-checked`. |
| `apps/web/app/features/ai/ui/chat-worktree-option.module.css` | **Create.** `--da-*` tokens. |
| `apps/web/app/features/ai/ui/chat-worktree-option.test.tsx` | **Create.** Labels, states, accessible name. |
| `apps/web/app/features/ai/hooks/use-session-submit.ts` | The `checkout?: boolean` option; `sendPrompt(text, files, beforeSend?, checkout = false, requestId = crypto.randomUUID())`; `onSubmit` passes `checkout && view.blank`; the two recovery paths omit `checkout`; `onRetryOutbox` calls `sendPrompt(text, [], () => composer.clear(), undefined, entry.requestId)`; `sendPrompt` stops acknowledging on success; the outbox stays durable until the receipt. The hook's `onRetryOutbox` and `useComposerOutbox` input callback become `(text: string, requestId: string) => Promise<void>`; the rendered `ComposerOutboxNotice.onRetry` remains a bound zero-argument button callback. |
| `apps/web/app/features/ai/hooks/use-session-submit.test.ts` | A plain submit carries `true` only while the option is set and the view blank; the command path and both recovery paths carry nothing; the retry reuses the entry's `requestId`; a creation refusal restores the draft and marks the outbox failed; a reload before the receipt keeps the entry; a matching receipt retires it. |
| `apps/web/app/features/ai/hooks/use-composer-outbox.ts` | The `submission` input and the retirement effect: acknowledge when `view.submission?.requestId` matches an entry in `pending[sessionId]` or `failed[sessionId]`, then clear the composer draft only if its current text still matches the retired entry; synchronously re-read the entry before acknowledgement so replay is a no-op (M9-1); `onRetry(text, requestId)`. |
| `packages/client-chat/src/composer-outbox-store.ts` | `dispatch` keeps the storage key and the stored JSON gains `sent: true`; `fail` keeps the key and marks the entry `failed` (it no longer removes it); `decodeStoredEntry` reads `sent` and restores a stored entry with `restored: true` and `sent: true`; `journal` admits a new entry only while the held entry is `sent` and not `restored`; `acknowledge` matches the entry in `pending` or `failed`; the module header's durable-copy rule becomes "durable until the receipt". |
| `packages/client-chat/src/composer-outbox-store.test.ts` | Pin `dispatch`/`journal`/`acknowledge` under the new rule, including a `restored` entry blocking `journal` and a matching receipt retiring it. |
| `apps/web/app/client.tsx` | No change: the connection wrapper is generic over the wire `Session`, so the new argument is absorbed without an app-seam edit. |
| `apps/web/app/routes/dashboard/chat/$sessionId.tsx` | Select `row` with `sessions.find((candidate) => candidate.id === view.sessionId)` (`undefined` while the list is not listed or the view is empty); call `useSessionWorktree({ view, row })`; add `heroAccessory` to the route's `chrome` (today `$sessionId.tsx:173-180` carries `{ error, disabled, pendingQueue, outbox, onError }`; `heroAccessory` is a `ChatPanelChrome` member at `chat-panel.types.ts:264`, seated by `chat/index.tsx:143`); the pill's label is `view.git?.branch` (`"HEAD"` when detached) and the checkbox is the control; pass `checkout: worktree.checked` to `useSessionSubmit`; pass `view.submission` to `useComposerOutbox`. |
| `apps/web/app/routes/dashboard/chat/$sessionId.test.tsx` | The control appears/hides (including `Detached HEAD` and the subagent row); the first submit carries the flag; a command keeps the checked state; a refusal keeps the draft; a reload before the receipt keeps the outbox entry; a matching receipt retires it; the outbox store reset the existing suite already uses (`$sessionId.test.tsx:472-474`) is kept per test. |
| `apps/web/app/features/ai/hooks/README.md`, `apps/web/app/features/ai/ui/README.md`, `apps/web/app/routes/dashboard/chat/README.md` | Replace "all six" with "all seven" in the hooks README (the only one that carries the count); name the seventh hook, the component and the seat in each owner. |

### Phase E — the record, architecture, roadmap and gates

| File | Change |
| --- | --- |
| `docs/designs/2026-11-18-new-session-worktree.md` | Finalize as `implemented` after Phases A–D and their gates; preserve the approval's `Reviewed:` line and retained review set. |
| `packages/host-interaction/src/definition.ts` | Amend `addApproval`'s "The caller writes 'interrupted' first" to name the no-run admission exception. |
| `packages/host-tools/src/approval-sequence.ts` | The "one fail-closed per-call sequence" copy names the admission as the exception that parks no run. |
| `docs/architecture.md` | State the implemented ownership in present tense (M9-8): the `Session checkout admission` row names `apps/backend/src/open/session-checkout.ts` (the admission, the call-bound approval that parks no run, the receipt), `packages/host-tools/src/permission.ts` (the one `sessionMutationPermission` decision and its shared read) and `packages/host-workspace/src/git.ts` (`SessionCheckoutError`/`SessionCheckoutErrorCode` and the `repository`/`workspaceIsRoot`/`head` summary facts); correct drift. The waiting-decision rule already says "a live call or tool task". |
| `docs/roadmap.md` | Remove completed `B16` under the root rule that finished work leaves the backlog; its cross-stack scope is recorded in this design's NFR cost, and its id is never reused. Keep `B16-R1` as a residual with its existing trigger. |
| `docs/designs/SITEMAP.md` | Regenerate with `pnpm run update-design-sitemap` after marking the design implemented. |

Phase gates:

- A: `vp check` after the contracts, host-tools, host-workspace and gateway copy/port changes.
- B: `vp check` on `apps/backend` and the backend suites (the host-side `GatewayHost` fakes in
  `gateway.test.ts` must compile with the new trailing argument); Phase C runs the gateway suite. The
  permission helper and its gate consumption are Phase A's, so Phase B's import compiles on a clean
  tree.
- C: `vp check` on `apps/backend` (the port's satisfier) and `vp run test` (the gateway's suite is in
  the same task).
- D: `vp check`, `vp run test` and `vp run build` (the web suite and build).
- E: `pnpm verify` once, plus `pnpm run verify-designs`, `pnpm run verify-md-links`,
  `pnpm run verify-docs-index` and `pnpm run update-design-sitemap`; `vp run build` once after the
  public package export surface changes.

## Verification Plan

- Contracts: the three summary facts, `repository: false` versus absent, the detached/unborn `branch`
  labels, the per-fact failure precedence, `CheckoutViewSchema`, the `submission` schema, and the
  optional `submit` arg.
- Host-workspace: the trailer's three `head` states (including the detached `# branch.oid`);
  `workspaceIsRoot` true for a repository root and for a pool checkout, false for a subdirectory,
  absent when `--show-toplevel` fails; `repository: false` only from the status read's
  `notRepository`; `spawnFailed` is `gitError`; `readGitBranch` unchanged; a git fixture pins the
  exact `--branch` bytes for attached, detached and unborn.
- Backend (`open/session-checkout.test.ts`): the happy path; the recorded own checkout continues
  without a git write; the recorded other directory refuses; a second admission while one runs refuses
  `CHECKOUT_IN_PROGRESS` and leaves no state; each reachable refusal (`CHECKOUT_NOT_TOP_LEVEL` on a
  seeded child header, `CHECKOUT_READ_ONLY`, `CHECKOUT_NOT_FIRST_TURN` with the entry kind,
  `WORKTREE_NO_WORKSPACE`, `WORKTREE_UNRESOLVED` including the pre-card `HEAD` check,
  the wrapped `WORKTREE_EXISTS` and `WORKTREE_COMMAND_FAILED`, `CHECKOUT_DIRECTORY_FAILED`);
  a post-allocation abort with `retained`, a pre-start abort without it, and an abort after allocation
  but before the directory write that leaves no recorded directory; under `ask`: the card is
  published before any git call, no `da.session-status` write (spy on `@durable-agents/host-session`),
  approve creates, deny refuses `CHECKOUT_NOT_APPROVED`, a reload rejects the wait and forgets the
  request, and the card is gone before the add starts.
- Permission: the `sessionMutationPermission` four-row table (read-only, auto, ask+child, ask); the
  gate's order (`auto → read-only → child → ask`) unchanged; the admission's child refusal under
  `read-only` and `auto`; the
  failed-read fallback in both callers.
- Receipt: the admission seam writes `queued`/`placed`, clears on `admitting` and stores nothing on
  `refused`; the open seed presents the latest `input` record that carries a `requestId` after a
  restart, including terminal admitted states; skips newer writes and seeds nothing for a page without a keyed input; a page outbox entry
  with the matching `requestId` retires and a restored entry's draft is cleared; a reload after
  admission retires on the first frame that carries the matching receipt; a retry reuses the entry's
  `requestId` and the host returns one
  submission id; a restored entry blocks the next `journal`; `sendPrompt` has no success `acknowledge`.
- Binder (`wire/session.test.ts`): the fake records `checkout:<id>` then `submit:<id>` in one array,
  with the `sessionCheckout` member present.
- End to end (`host-workspace.test.ts`): a submit with `checkout: true` creates the branch, writes the
  document, journals, presents the receipt and the frame; a refused creation leaves no journal; a
  reload during the admission leaves the outbox entry.
- Gateway (`gateway.test.ts`): the submit flag; the one-arm mapping; a real gateway; the seeded
  `WORKTREE_EXISTS` case (deterministic); no `details` in the refusal.
- Web: the offer states; the checked-state reset; the first-submit flag; the command path; both
  recovery paths; the retry's request id; the refusal draft/outbox; accessible names; the
  receipt-based retirement.
- `vp run test` on the touched packages as each phase lands; `vp run build` once after the public
  export surface changes; `pnpm verify` once, before the change is called done.

Manual: create a session in a repo, check on the session page, send, assert the branch, the checkout
path, the first turn's tool cwd and the receipt; reload during the add and assert the outbox entry;
repeat with the box clear, in a non-repository workspace, in a subdirectory, in a detached work tree,
in a `read-only` session and with `ask` accept/decline/reload; run a slash command before sending;
reload before and after; fork a checkout session.

## Risks and Mitigations

- **The submit admission adds latency before the journal.** It is one git process plus one document
  commit, bounded by 300 s worst case; the composer stays usable and the input row is taken over only
  while the approval card waits. A page close aborts; the checkout may remain and the next send uses
  it.
- **HEAD isolation (M9-3).** A checkout starts at committed `HEAD`, not the primary tree's dirty or
  untracked files. Those changes are absent from the isolated first turn; detached `HEAD` supplies
  a commit, not a source branch name. The operation never copies the primary working tree.
- **The first turn's prompt context describes the fixed root.** The agent-instructions and workspace
  contexts are composed before the admission writes the effective directory, so the model sees the
  checkout through the per-call wrap, not through its prompt.
- **Under `ask` the first Send is a two-decision funnel.** The reader ticks, sends, then approves; a
  reload between Send and Approve discards the approval and returns an outbox entry, and the retry is
  an ordinary submit at the fixed root when no directory was recorded (M9-4), not a fresh card.
  `auto` sessions have no card. The wait has no deadline: its bound is the broker queue
  and the reader's answer, not the 300 s git step. This is the fixed call-bound choice, stated here as
  a cost.
- **The outbox entry is durable until the receipt.** A reload before admission shows `Not sent` with
  Retry; the retry reuses the entry's `requestId`, so a send the host already admitted returns the
  existing submission instead of writing a second message. A retry reuses the entry's `requestId`,
  which the host deduplicates, so the retry path writes no second message for that request.
- **A second send during the admission.** The composer is not disabled; the in-flight guard refuses
  the second admission `CHECKOUT_IN_PROGRESS` before any git process, so no second creation runs.
  Nothing is corrupted: the draft returns.
- **Fork keeps the shipped `current` policy.** A fork of a checkout shares it; unchanged by this
  design.
- **The pool grows.** No count is read; the removal copy names `git worktree remove` and
  `git branch -D`, and `B16-R1` tracks the crash residue with its trigger.
- **The pool is a hostile-input surface.** A pre-seeded `.agents/worktrees/wt-…` checkout or a
  `.gitattributes` filter in a workspace opened from an untrusted source meets the creation path. The
  primitive refuses a symlinked or non-directory pool and requires the `*` ignore; the pre-seeded
  checkout keeps `B16-R1`'s trigger, and the filter is an accepted residual with its own trigger ("a
  hostile `.gitattributes` in a workspace opened from an untrusted source").
- **A directory-commit failure leaves a checkout.** The refusal names the path and the removal
  commands; the next send does not adopt it.
- **A name collision refuses, it does not enter.** The generated name carries 32 bits of the session
  UUID; a hand-made checkout whose path and branch match the generated name makes the primitive
  refuse `WORKTREE_EXISTS`. The admission never adopts an unrecorded checkout, so the collision is a
  refusal, not a silent entry.
- **Read-only vs sandbox.** The preset refuses before git; a read-only sandbox mode can fail the add
  as `WORKTREE_COMMAND_FAILED`. The copy distinguishes the two.
- **The approval has no rail mark.** No run exists to park, so the card in the composer seat is the
  only waiting surface; the rail draws nothing and the session row raises no watermark. A reload
  cancels the creation; a page close forgets the request.
- **The page cannot see a recorded non-checkout directory.** On a blank session whose
  `da.working-directory` names a plain directory or the workspace root itself, the host refuses
  `CHECKOUT_ALREADY_SET` before any git write and the draft returns; the page cannot see that fact. A
  `working-directory` view fact is out of this design. The checkout's own git read is the same kind of
  gap: when it fails, `SessionView.checkout` and the `· worktree` suffix are absent until the next read,
  and the recorded directory is the only trace. Trigger: a reader reports a checkout with no chip.
- **`branch` gains the unborn name.** The header chip reads it where the shipped summary read drew
  nothing; the detached pill uses `head`, and the unborn pill uses `branch`.
- **Two tabs.** The guard refuses the second admission; the first-turn check is a read and the host
  re-reads the transcript, so a concurrent entry refuses `CHECKOUT_NOT_FIRST_TURN`.
- **The pool `.gitignore`.** `createGitWorktree` writes the pool's ignore file; the primary root must
  ignore `.agents/worktrees/`; the test pins the precondition.
