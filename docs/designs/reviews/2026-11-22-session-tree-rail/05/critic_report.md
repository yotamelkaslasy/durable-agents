# Stage 7 — Critic Review

Target: FeatureRange lines 1-308. Reviewers: `egm-design` (feature-spec-standard),
`egm-structural` (feature-spec-standard), `egm-style` (no standard).

## Verdict

The feature spec passes the standard's structural checklist and its Alternatives and Risks sections
already meet the bar. The review is not clean: the design asserts several facts that the code or its
own contracts contradict, and it leaves the acknowledgement and limit seams under-specified. Six
Blockers and fourteen Majors are reported.

## Findings — egm-design

### D1 — Blocker — The Non-Goal's "no host producer" basis is false

Lines 84, 138-152, 61-62, 107. The Non-Goal defers "other summary facts without host producers", but
the core contracts depend on `archived`, `completionUnread`, `SessionRefused`, `origin` and
`parentId`, which are host-published (`packages/contracts/src/session/index.ts:1456-1498`). Reword
the Non-Goal to the actual basis (no demonstrated reader need / cosmetic) and name the host-published
facts the design does use.

### D2 — Blocker — "Two existing workspace-grouped modes" is wrong and drives the D12 qualifier

Lines 31, 33-42, 131-134, 574-585. The rail's workspace branch is one flat rendering; the
`remote_sessionGroupModeSchema["surface"]` lists three modes. The in-place qualifier "in
workspace-grouped modes" would re-scope a live deviation to a category the architecture document does
not recognize. Define the qualifier by symbol (every rendering path that skips worker rows / uses
`resolveSessionRailMark` with `subagents`), restate the count, and treat the architecture edit as an
observable-scope change with its own risk.

### D3 — Blocker — `origin` omits `role` and the design never reconciles them

Lines 24-26, 138-146, 667-674; `packages/contracts/src/session/index.ts:1459` and `:1468`. The host
publishes `role: "session" | "worker"` and an optional `origin` independently. The design makes
`origin` canonical for policy while the row badge uses `role`. A `role: "worker"` row without
`origin` is a lead/fork by kind, gets structural verbs and loses the tree activity label. State the
disagreement rule and add a V3 fixture for each divergent pair.

### D4 — Blocker — "Mark as read in every grouping" changes existing workspace behaviour

Lines 71-72, 111-113, 231-246, 375-382, 602-611, 661-666. The call site already passes
`onMarkReadRequest` unconditionally. The three-case switch adds new skipped copy on the shared
rail-wide `mutations.refusal` alert (`chat-session-list.tsx:545-549`), so workspace behaviour does
change. The design also conflates an open refusal (`onRefusedOpen`, `mutations.status`) with an
acknowledgement failure. Split the "every grouping" goal from the failure/skipped copy and state
whether the error is row-scoped or rail-global.

### D5 — Major — `attention`/`defaultOpen` cycle behaviour is unspecified

Lines 195-200, 220, 146, 671. The functions are applied to display nodes but describe transitive
descendant relationships the display forest may have cut. State that they are computed over the
display forest after reattachment, and add a cut-cycle fixture in both directions. A reveal arriving
before data also has no defined behaviour.

### D6 — Major — The mutation hook cannot enforce three of the four admission rules

Lines 233-245, 446-451, 574-577, 342-349. `runStatus`, `completionUnread` and `archived` can be
re-read from the passed `SessionSummary`; `refused` is not on `SessionSummary`, and "capability" is
never named. State which fields are re-read and from where, name the capability symbol, and add a V2
stale-eligible dispatch assertion.

### D7 — Major — `autoLimit` raises the watermark without a gesture

Lines 199-203, 58, 84-85, 683-694. The shipped hook raises only inside gestures. `autoLimit` raises
on membership/attention changes and can override a manual Show less. State whether it overrides, and
fix the render order between "Show less resets to baseline" and "attention changes raise it".

### D8 — Major — `liveScheduleCount` subtree aggregation is asserted but not validated

Lines 68-69, 177-179, 400, 408, 525-528, 694-697. `session-schedule-facts.ts` is run unchanged. If
the helper is per-session, the aggregate must sum included-family counts without double-counting the
root. Name the exactness requirement and the root-once rule.

### D9 — Nit — Lead versus display root

Lines 23-29, 138-146. A worker can be a display root after promotion, so display root is not the
same as lead. Say so and define `displayRoot` as `parentId === undefined` (or add the field).

### D10 — Nit — Open Questions is not empty

Lines 87-90, 268-273, 718-729. Responsiveness evidence is owned by issue #242. List it as a
conditional gate, not only as a risk.

### D11 — Nit — The B acceptance arrives after implementation

Lines 90, 711-716. Depth, keyboard and hover closure rely on a B check that runs after code. Either
move the proto-check ahead of phase 3 or mark those contracts provisional until B.

### D12 — Nit — Unverified symbols in the verification plan

Lines 326-337, 345-350, 352, 617-625. The "eight-radio menu assertion" count is not confirmed as a
hard count; `chat-session-list.test.tsx:2894-2920` contains two acknowledgement tests. Cite the
literal assertion or drop the numeric claim.

## Findings — egm-structural

### S1 — Blocker — `SessionTreeStateDeps` cannot express the reveal/prune contract

Lines 425-444 versus 216-229. The hook has no path index, no path event, no settle/ack, and no
mount anchor. `routeSessionId` is declared a sync input, not a repeat-gesture detector, yet
`reveal(id)` is "the only gesture input". The contract cannot distinguish a reconcile from a
re-render, cannot implement "track applied path edges", and cannot implement authoritative pruning
from `authoritativeSessionIds` alone. `sessionRows(null)` returning roots on first render is prose,
not a contract; `visible slice` returns bare nodes with no key. Define the gesture event, path
result, settle signal, mount anchor and pruning input.

### S2 — Major — `SessionTreeInputs` omits the family-activity index

Lines 414-421. No workspaces and no running-subagent index; `familySubagentCount` and
`familyUpdatedAt` cannot be derived from the declared inputs. The "stable empty workspace groups"
sentence names a state input that is not in the contract. Add the index or state the existing feed
that carries it.

### S3 — Blocker — Summary scope is contradictory

Line 84 versus 172-178 versus 167-168. Counts are simultaneously "forbidden summary facts",
"mandatory six execution buckets", and split between header running count and family running count.
A running worker under an archived owner makes the header and summary disagree without a stated
intent. Define the summary's counting domain once and state why the header count differs.

### S4 — Major — The ownerless-worker "only" rule has a dangling "otherwise"

Lines 140-146. "Without an available owner, retain workers under default/show; under only include a
worker only when its own archived bit is set" has no rule for the first half and contradicts "a
worker's own archived bit never changes inclusion". State the three filter cases as a table.

### S5 — Major — `effectiveLimit` has two implementations

Lines 203, 213, 226-227, 534. One definition has three components; Show less clears "the manual/reveal
raise" and resets the automatic mark; `raised` merges manual and reveal. Nothing says whether reveal
and manual limits are one field or two, which decides whether Show more after a reveal adds five on
top. Name the fields and the precedence.

### S6 — Major — The renderer prop list is missing disclosure inputs

Lines 485-494, 536-539, 545, 207. `ChatSessionTreeProps` has no `isExpanded`, `onToggleExpanded` or
disclosure callback, although the disclosure is the only expand/collapse control. It also lacks the
props needed to satisfy the row-status branch. Complete the contract or state that `state` carries
all of them.

### S7 — Major — Review-custody claim cannot be checked from the design

Lines 730-736, 90, 562. The design asserts a completed gate on the 1,035-line revision, but no
retained set is visible in the design's own tree from the review's read and the sitemap has no
`Reviewed:`. The prototype disclaimer conflicts with the phase tables that revise the prototype.
Name the evidence path or drop the completed-gate claim.

### S8 — Nit — "Mark as unread" is grouped with summary facts

Lines 76-85. Separate mutation non-goals from summary non-goals.

### S9 — Nit — The codec claim is true but too broad

Lines 164-165. `view-options.ts:22` accepts the mode, but the menu comment and the existing
`chat-session-list.test.tsx:2939-2955` assertion are not named. Name the existing test so phase 1
does not look like it adds it.

### S10 — Nit — "Starts with a five-row base limit" is inaccurate

Lines 66-67 versus 199-200. `baseline` can exceed five; say "a minimum of five".

## Findings — egm-style

### Y1 — Major — The architecture edit is written as a settled fact

Lines 33-42, 288. The section says architecture "records", "adds" and "gain[s]" the qualifier, but
the edit has not landed. Write it conditionally, name the exact archive tag
`design-record-archive-2026-11-15`, and do not claim the architecture already names Session Tree.

### Y2 — Major — The interaction count is asserted as a goal, not an acceptance

Lines 56-58. No recorded result meets "one disclosure per ancestor", and the prototype is declared
non-evidence. State it as an acceptance criterion that B will measure and name the recorded
artifact. Drop the latency disclaimer here or move it to NFR.

### Y3 — Major — Summary coverage is self-contradictory

Lines 68-69, 171-179, 192-198. "Family-wide, root once" and "subtree-scoped per node" cannot both be
true without a named counting domain. Define "the display subtree rooted at the node, including the
node" and use that name in `attention`, `defaultOpen`, and the root-summary sentence.

### Y4 — Major — Mark-as-read eligibility is stated four ways

Lines 111-113, 233-236, 70, 246-252. CUJ 5 has no owner condition, the technical plan adds "owner
archival does not disqualify a worker" and "no own archive/refusal", Goals says every grouping, and
forks appear only in the menu exception. State one closed predicate with the worker and fork
exceptions, and say whether workspace modes are included.

### Y5 — Major — "In every grouping" has two meanings

Lines 70-72 versus 167-168. One says the action is added everywhere; the other says the header value
is unchanged everywhere. State the scope once.

### Y6 — Nit — Heavy, partly undefined vocabulary

Lines 9, 12, 19, 124-125, 147-150, 193-203, 211-213, 252. "Fixed-size family facts",
"owner-controlled worker inclusion", "first-paint codec" and similar compounds invite a second
interpretation. Use the defined terms verbatim or remove the compound.

### Y7 — Nit — `baseline`/`autoLimit` precedence is unstated

Lines 199-203, 209, 212-214, 295-297. `effectiveLimit` gives `autoLimit` precedence over the manual
limit, while "Show more sets the manual limit to `effectiveLimit + 5`" defines the manual limit in
terms of the result. State the precedence and calibrate the claim about the shipped helpers.

### Y8 — Nit — Show-more label count is ambiguous

Line 212. "min(5, remaining entries)" does not say relative to which set. Say "entries beyond
`effectiveLimit` in this list" and name the formatter.

### Y9 — Nit — `attention` versus `defaultOpen` unread behavior

Lines 195-200. `defaultOpen` excludes own-only running/waiting but not `completionUnread`. State
whether an unread-only descendant opens ancestors on its own.

### Y10 — Nit — Terminology drift

Lines 145-146, 157-158, 293, 222-224. "Promotion"/"display-root promotion" and `directoryCurrent`
are undefined. "Two review gates" cites review outcomes without an artifact.

### Y11 — Nit — Defensive caveat placement

Lines 58, 90, 209, 242, 302-305. Move the latency denial to NFR or drop it; move the prototype
disclaimer to the Verification Plan; keep the failed-state and stale-window sentences; calibrate the
depth sentence into the B acceptance.

### Y12 — Nit — Redundancy in Goals and Alternatives

Lines 59-62, 76-77, 282-289. The preservation goal restates the Non-Goal and Alternative 1, and
Goals mixes reader outcomes with implementation-preservation rules. Keep Goals reader-visible and
move preservation to Scoped change.

## Instrument notes

- `egm-design` and `egm-structural` report the supplied absolute standard path was denied by the
  sandbox; each read the byte-identical worktree copy at `.agents/egm/resources/document_standards/`
  and completed. This is a required-path deviation, not a clean read-evidence verdict.
- The design reviewer's source check says the rail's workspace branch is one flat rendering shared
  by both workspace modes; the design's "two modes" count refers to the two grouping values, not two
  row-rendering branches. That distinction is part of D2/S3 and must be settled by the author.
