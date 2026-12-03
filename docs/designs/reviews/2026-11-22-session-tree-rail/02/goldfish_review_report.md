# Goldfish Annotated Review Report

## Current checkpoint — Readiness round 2

Status: working review manually concluded by the user with findings open. No round-2 target or code edits; no convergence or implementation approval.
Reviewed target: blob 80e3265cd0f994e6ce5563f71f0e1654b44434f6, SHA-256
f3bd3adcb98872ed085573debda69c983788059dd9fbf480cb5f47cacbac60d7;
DetailedRange 348–917, feature context 1–347.

Three fresh reviewers completed with 2 Major and 2 Nit findings, no Blocker. Round 2 is not clean;
clean streak remains 0/2. Complete raw reports are appended to implementation_readiness_report.md.

| Raw item | Severity | Open obligation |
| --- | --- | --- |
| S9-codebase-r2-1 | Major | Define Show more/Show less visibility and give controlled slices hook-owned reset/presentation facts; identical rows/hiddenCount can have different reset behavior. |
| S9-style-r2-1 | Major | State the outstanding family-unread scope decision explicitly; separately unresolved conflicts with Open Questions saying no v1 choices remain. |
| S9-readiness-r2-1 | Nit | Add a sufficiently deep pure-model chain/owner-resolution fixture to enforce iterative stack safety, not just six-generation browser checks or a breadth-only helper test. |
| S9-style-r2-2 | Nit | Remove repeated review-status disclaimers while preserving operational tests, evidence reporting and browser checks. |

The new scope-wording finding targets the sentence introduced by applied K04; reverting that added
sentence removes this wording issue, meeting the upstream churn condition. This does not resolve
the earlier functional unread-family gap or authorize a rollback. The style report offers v1
exclusion as one possible wording; the user has NOT selected that scope. Do not silently drop the
unread indicator or claim all product choices are resolved merely to remove the sentence.

Choose manual conclusion with findings open, continue beyond churn, or return the proposal to
drafting. Continuing permits evaluation and another proposed resolution, not automatic edits.
The two rounds do not establish convergence, and no third round has been dispatched.

## Earlier approved proposals and checkpoints — historical record

## Current checkpoint — Stage 9 round 1

Status: resolved — the user approved all nine documentation suggestions, now applied; awaiting
the next readiness-round checkpoint, not a new review result. Prototype code is unchanged.
Amended blob: 80e3265cd0f994e6ce5563f71f0e1654b44434f6; SHA-256 f3bd3adcb98872ed085573debda69c983788059dd9fbf480cb5f47cacbac60d7.
Current target: 917 lines; FeatureRange 1–347, DetailedRange 348–917.
Reviewed/proposed base: DetailedRange 347–666 at blob e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45,
SHA-256 e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be. Original proposals follow.

All three reviewers completed. Raw reports retain 6 Major and 3 Nit findings; the duplicated activity
mark concern groups into one item. Add the carried Stage 6 owner-chain Nit below: nine proposed
work items, five Major and four Nit. Stage 7/8's unfixed obligations are NOT part of this fix batch.
Round 1 is not clean, clean streak 0/2, cap five rounds. No Stage 9 churn has been judged yet.

The user explicitly selected Auto accept all nine proposed documentation fixes. Accepted/applied: 9;
contested/escalated/declined: 0. This includes K01's narrowly identified feature-line alignment, K02's
final declarations/table contracts and K06's comment-only future modification-boundary addition.
The original proposed text below is retained as the approval record, not another request to apply
the same edits. No source implementation is authorized. Applied fixes are not loop-settled findings
or a clean round; earlier Stage 7/8 open findings remain separately recorded.

### K01 [egm-implementation-readiness] — Severity: Major

- **Affected scope:** detailed 455–459, 614–617 and coordinated feature 226–233.
- **Raw ID:** S9-readiness-r1-1.
- **Discrepancy, copied:** “If attention has automatically raised a list to 30 while its manual
  limit remains five, incrementing the manual limit to ten reveals nothing.”
- **Rationale:** The visible five-row increment must use the current effective limit, not a stale
  manual component. This states the intended interaction instead of leaving two implementations.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed contract:** Set manualLimit to currentEffectiveLimit + 5 on Show more sessions,
  where effective is max(base, auto, manual/reveal). Manual increments may exceed 50; only automatic
  attention is capped. The label's increment is min(5, remaining rows). Preserve the independent
  schedule budget. Replace the feature sentence saying only manual plus five with this rule and
  repeat the actionable arithmetic in the hook contract. Add hook/list tests for auto30/manual5
  becoming effective35 on one click, auto50 becoming manual55, the last partial page, and unchanged
  sibling/root/schedule limits. These are explicitly authorized scope coordinates if accepted.

### K02 [egm-implementation-readiness] — Severity: Major

- **Affected scope:** 412–415, 442–447, 455–478; atomic phase 3 at 501–505.
- **Raw ID:** S9-readiness-r1-2.
- **Discrepancy, copied:** “The plan specifies responsibilities and substantial behavior, but
  leaves the implementer to design the new hook’s exported input/output types, controlled renderer
  props, structured parent/owner unions, and the seam carrying tree aggregate activity into the
  shared row.”
- **Rationale:** These are shared file contracts, not private local variable naming. Pick one data
  path explicitly: the renderer projects aggregate counts/context, and the shared row invokes the
  tree resolver; do not expose both pre-resolved marks and conflicting count inputs.
- **AI Suggestion:** PROPOSE FIX.
- **Proposed insertion:** Add the declarations below to the detailed interface subsection. They
  are proposed final contracts in their named owning files, not executable code added by this review.
  Imports come from existing contracts/local owners. Private type aliases stay private unless a
  named producer/consumer imports them; no unused exports or runtime dependencies are added.

```ts
// session-tree.ts: final model contracts; helpers/aliases stay private unless imported.
type SessionTreeKind = "lead" | "fork" | "subagent";
type OriginalSessionParent =
  | { readonly kind: "none" }
  | { readonly kind: "available"; readonly id: string; readonly title: string | undefined }
  | { readonly kind: "unavailable"; readonly id: string };
type SessionTreeOwner =
  | { readonly kind: "none" }
  | { readonly kind: "known"; readonly id: string; readonly archived: boolean };
export interface TreeDescendantActivity {
  readonly running: number;
  readonly waiting: number;
}
export interface SessionTreeRowContext {
  readonly lineageKind: SessionTreeKind;
  readonly originalParent: OriginalSessionParent;
  readonly owner: SessionTreeOwner;
  readonly workspaceName: string | undefined;
  readonly activity: TreeDescendantActivity;
}
export interface SessionTreeNode {
  readonly session: SessionSummary;
  readonly kind: SessionTreeKind;
  readonly parentId: string | undefined;
  readonly originalParent: OriginalSessionParent;
  readonly owner: SessionTreeOwner;
  readonly archived: boolean;
  readonly rootPinned: boolean;
  readonly workspaceName: string | undefined;
  readonly depth: number;
  readonly siblingIndex: number;
  readonly children: readonly SessionTreeNode[];
  readonly schedules: readonly ScheduleTaskView[];
  readonly liveSchedules: readonly ScheduleTaskView[];
  readonly familyMemberCount: number;
  readonly familyStatusCounts: Readonly<Record<SessionRunStatus, number>>;
  readonly familyUnknownStatusCount: number;
  readonly familyForkCount: number;
  readonly familySubagentCount: number;
  readonly runningDescendantCount: number;
  readonly waitingDescendantCount: number;
  readonly hasAttention: boolean;
  readonly liveScheduleCount: number;
  readonly familyUsageTokens: number | undefined;
  readonly usageKnownMemberCount: number;
  readonly familyUpdatedAt: number;
}
export interface SessionTree {
  readonly roots: readonly SessionTreeNode[];
  readonly byId: ReadonlyMap<string, SessionTreeNode>;
}
interface SessionTreeInputs {
  readonly sessions: readonly SessionSummary[];
  readonly workspaces: readonly WorkspaceRowView[];
  readonly schedulesBySession: ReadonlyMap<string, readonly ScheduleTaskView[]>;
  readonly archivedIds: ReadonlySet<string>;
  readonly pinnedIds: ReadonlySet<string>;
  readonly archivedFilter: ArchivedFilter;
}
export declare function deriveSessionTree(input: SessionTreeInputs): SessionTree;
export declare function ancestorIdsOf(tree: SessionTree, sessionId: string): readonly string[];

// use-session-tree-state.ts: root selector is exactly null; parent IDs select child lists.
interface SessionTreeStateDeps {
  readonly enabled: boolean;
  readonly tree: SessionTree | null;
  readonly routeSessionId: string | undefined;
  readonly authoritativeSessionIds: ReadonlySet<string> | null;
}
export interface SessionTreeState {
  readonly isExpanded: (sessionId: string) => boolean;
  readonly sessionRows: (parentId: string | null) => SessionWatermarkRows<SessionTreeNode>;
  readonly scheduleRows: (sessionId: string) => SessionWatermarkRows<ScheduleTaskView>;
  readonly toggleExpanded: (sessionId: string) => void;
  readonly showMoreSessions: (parentId: string | null) => void;
  readonly showLessSessions: (parentId: string | null) => void;
  readonly showMoreSchedules: (sessionId: string) => void;
  readonly showLessSchedules: (sessionId: string) => void;
  readonly reveal: (sessionId: string) => void;
}
export declare function useSessionTreeState(deps: SessionTreeStateDeps): SessionTreeState;

// chat-session-row.tsx: factor existing callbacks into this exported shared action contract.
export interface SessionRowActions {
  readonly onRenameRequest: (session: SessionSummary) => void;
  readonly onArchiveRequest: (session: SessionSummary) => void;
  readonly onUnarchiveRequest: (session: SessionSummary) => void;
  readonly onPinRequest: (session: SessionSummary) => void;
  readonly onUnpinRequest: (session: SessionSummary) => void;
  readonly onMarkReadRequest?: ((session: SessionSummary) => void) | undefined;
  readonly onCopyIdRequest: (session: SessionSummary) => void;
  readonly onDeleteRequest: (session: SessionSummary) => void;
  readonly onForkRequest: (session: SessionSummary) => void;
  readonly onArchivedOpen: () => void;
  readonly onRefusedOpen: (refusal: SessionRefusal) => void;
}
interface SessionRowCommonProps extends SessionRowActions {
  readonly session: SessionSummary;
  readonly activeSessionId: string | undefined;
  readonly archived: boolean;
  readonly pinned: boolean;
  readonly runtimeAvailable?: boolean;
  readonly container?: "li" | "div";
  readonly pinEligible?: boolean;
  readonly markReadEligible?: boolean;
  readonly markReadPending?: boolean;
  readonly schedules?: readonly ScheduleTaskView[] | undefined;
  readonly drag?: SessionRowDrag | undefined;
}
type SessionRowActivityProps =
  | { readonly treeContext?: undefined; readonly subagents?: readonly SessionSummary[] | undefined }
  | { readonly treeContext: SessionTreeRowContext; readonly subagents?: never };
type ChatSessionRowProps = SessionRowCommonProps & SessionRowActivityProps;

// chat-session-tree.tsx: controlled renderer; SessionRowActions comes from the shared row.
interface ChatSessionTreeProps {
  readonly tree: SessionTree;
  readonly state: SessionTreeState;
  readonly activeSessionId: string | undefined;
  readonly runtimeAvailable: boolean;
  readonly actions: SessionRowActions;
  readonly canMarkRead: (sessionId: string) => boolean;
  readonly markReadPendingIds: ReadonlySet<string>;
}

// chat-session-status.tsx: extend the existing run/subagents union with this member.
type WorkflowRailMark = Readonly<{
  kind: "workflow";
  activity: "running" | "waiting" | "mixed";
  running: number;
  waiting: number;
  label: string;
}>;
export declare function resolveSessionTreeRailMark(
  session: Pick<SessionSummary, "runStatus" | "completionUnread">,
  activity: TreeDescendantActivity,
): SessionRailMark | undefined;
interface ChatSessionHoverDetailsProps {
  readonly title: string;
  readonly status?: SessionRunStatus | undefined;
  readonly mark?: SessionRailMark | undefined;
  readonly updatedAt?: number | undefined;
  readonly archived?: boolean;
  readonly schedules?: readonly ScheduleTaskView[] | undefined;
  readonly subagents?: readonly SessionSummary[] | undefined;
  readonly usageTokens?: number | undefined;
  readonly treeContext?: SessionTreeRowContext | undefined;
}

// use-session-list-mutations.ts: replace/add these fields in the existing interfaces.
interface MarkReadDependencies {
  readonly getCurrentSession: (sessionId: string) => SessionSummary | undefined;
  readonly isOwnArchived: (sessionId: string) => boolean;
  readonly runtimeAvailable: boolean;
  readonly acknowledgeRun?: ((sessionId: string) => Promise<SessionCall<void>>) | undefined;
}
interface MarkReadControls {
  readonly canMarkSessionRead: (sessionId: string) => boolean;
  readonly markReadPendingIds: ReadonlySet<string>;
  readonly markSessionRead: (session: SessionSummary) => void;
}
```

Additional exact semantics accompany those declarations:

- The model produces each node and immutable family facts, with siblingIndex zero-based in the
  sorted full sibling/root list. ancestorIdsOf returns root-to-parent IDs, excluding the target;
  an absent target returns empty. schedules contains existing all-status card order; liveSchedules
  contains its active/paused subset. hasAttention includes own/deep running, waiting and unread.
- The hook alone owns UI lifetime and gestures. sessionRows(null) means roots; string means that
  parent's children. Missing/inactive models return empty row slices without pruning stored state.
  Unknown toggle/overflow targets are no-ops; unknown reveal targets remain pending. Each public
  reveal(id) call is a new explicit gesture, including same-session search selection. Route-target
  changes enqueue through the same internal path logic; coalesce a matching route transition that
  directly follows its search reveal, rather than reopening the path a second time.
- The orchestrator calls reveal(id) before clearing search/navigating, supplies full-current IDs
  only when directoryCurrent, and passes the returned state unchanged to the controlled renderer.
  The renderer projects SessionTreeRowContext from the node, including descendant counts, and
  supplies actions, pending IDs and current eligibility. It does not resolve statuses or hold UI
  state. No copied subtree arrays are required to build context.
- A row with treeContext calls resolveSessionTreeRailMark(session, treeContext.activity). Without
  it, the existing direct-subagent resolver receives subagents. The row union forbids supplying
  both contexts. Derive structural read-only policy from treeContext.lineageKind being subagent;
  remove prototype readOnly/lineageKind/parentTitle/workspaceName tree props in atomic phase 3.
  Container defaults to li. pinEligible defaults true in workspace rows; tree callers set it only
  for root leads/forks, while own archived/refused/runtime guards continue. Nested rows receive
  pinned false. markReadEligible defaults false; markReadPending defaults false and disables an
  otherwise visible eligible action. No worker structural verbs become available.
- Mutation dependencies gain MarkReadDependencies fields and controls gain MarkReadControls fields,
  replacing the old acknowledgement type rather than merging incompatible declarations. Keep
  unrelated fields unchanged. canMarkSessionRead reports fact/capability eligibility excluding the
  separate pending flag; the handler also checks synchronous per-ID admission. Both read latest
  dependency values, even through a stale row callback. Rail acknowledgement awaits the wire method
  and returns void. No client port or wire declaration is changed.
- Hover details receive treeContext unchanged; retain their normal status, mark, schedule, own
  archive and usage props. The hover-card wrapper forwards that same details prop type while
  retaining its existing trigger/suppression controls. Parent identity fallback is not a heading.
- Update model producers, hook, renderer, row, hover, orchestrator and their tests together in phase
  3; phase 2 may keep explicit temporary compatibility props, removed by phase 3. Typecheck all
  final producers/consumers; doc declarations are not claimed compiled against the old prototype.

### K03 [egm-codebase-details] — Severity: Major

- **Affected scope:** 383, 437–440, 455–460, 655–656.
- **Raw ID:** S9-codebase-r1-1.
- **Discrepancy, copied:** “The plan requires unchanged reuse of raiseWatermarks, but that helper
  copies the entire accumulated record for every individual raise.”
- **Rationale:** Source inspection confirms per-raise object spreading. K raises can copy an
  increasing record repeatedly. Preserve semantics, not that implementation cost; no new generic
  state framework or global render budget is needed to fix this helper-level issue.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed algorithm:** Change the already-allowlisted session-list-watermark.ts helper
  to one lazy string-keyed record copy at the first actual raise, using Object.fromEntries of
  Object.entries(marks), held in a mutable local result for the rest of that reconciliation. Read
  subsequent values from that result. Write raised own data properties without cloning again;
  return the original input object when nothing rises. Preserve base, monotonicity, unrelated
  enumerable string keys and safe own-key writes. Replace unchanged-implementation wording with
  semantically preserved batched reuse; workspace results/identity behavior stays unchanged.
- **Verification:** Extend the existing helper suite with 2,000 parent requirements, mixed raised/
  unchanged entries, no-lowering, own-key preservation and no-op identity. In isolated pure-helper
  tests, spy on Object.entries and Object.fromEntries: exactly one copy-pair invocation for the
  many-raise call, zero for a no-op, with spies restored afterward. Couple the operation-count guard
  to the explicit single-copy algorithm and result assertions, not timing thresholds. Do not add
  an unstable compiler-AST dependency: installed TypeScript 7's main export is version metadata,
  not the older compiler API. No manifest change or new test file.

### K04 [egm-implementation-readiness, egm-codebase-details] — Severity: Major

- **Affected scope:** 474–478, 607–613.
- **Raw IDs:** S9-readiness-r1-3; S9-codebase-r1-2.
- **Discrepancy, copied from readiness:** “It does not define the outcome when both counts are
  nonzero, the corresponding visual treatment, or whether the accessible label names both populations.”
- **Rationale:** Existing direct-subagent activity is running-only and cannot implicitly define
  the new waiting/mixed contract. Supply a deterministic table for the K02 resolver/mark type.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed resolver table:** Own running/interrupted/failed/aborted always retains its own
  run mark. Missing, idle and completed (including completed-unread) are resting for this resolver.
  An archived/refused row still suppresses marks through its existing own-state guard.

| Resting row descendant counts | Result | Exact accessible-label rule | Existing visual |
| --- | --- | --- | --- |
| running=0, waiting=0 | Existing own mark/absence from resolveSessionRunStatus | Existing own-state label; completed reminder remains gated by unread | Existing own-state presentation |
| running>0, waiting=0 | workflow, activity running | N descendant(s) running | Existing static direct-subagent ring geometry, not the animated own-run ring |
| running=0, waiting>0 | workflow, activity waiting | N descendant(s) waiting | Existing warning StateDot |
| running>0, waiting>0 | workflow, activity mixed | R descendant(s) running, W descendant(s) waiting | Same existing static activity ring; both populations named |

Use descendant for exactly 1, descendants otherwise; omit zero populations. Examples: “1 descendant
running”, “2 descendants waiting”, “1 descendant running, 2 descendants waiting”. Payload running/
waiting are the actual descendant counts; no host status is rewritten. Draw the new union branch
exhaustively, reusing existing local SVG/StateDot code and tokens without a status-sheet change.
Keep direct-subagent labels/behavior unchanged. When workflow activity is derived, hover shows its
activity label separately from the recorded own-status line; do not apply the workspace direct-
subagent suppression rule to that own outcome. Test all rows crossed with own completed unread/read,
idle/missing and priority states, checking both counts/labels and the preserved own-state outcomes.
This does not silently add the separate root-family unread signal still open from Stage 7/8.

### K05 [egm-style] — Severity: Major

- **Affected scope:** 467–469, 596–598; feature contract already distinguishes settlement/convergence.
- **Raw ID:** S9-style-r1-1.
- **Discrepancy, copied:** “Waits can mean keeping the request pending until a roster update arrives.”
- **Rationale:** Pending belongs to the request, not the lifetime of a host reminder. Remove the
  ambiguous verb instead of introducing a new convergence wait or local unread mirror.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed replacement:** “On ok, do not change unread state locally; the reminder clears
  only through a host-published roster update. Release pending when the acknowledgement call
  settles, including when publication has not yet arrived.” Keep failed/skipped branches and finally
  cleanup. Test ok-before-roster with pending false, unread still true, and later host clearing.

### K06 [egm-codebase-details] — Severity: Nit

- **Affected scope:** 393, 442–445, 629–630 and the modification boundary.
- **Raw ID:** S9-codebase-r1-3.
- **Discrepancy, copied:** “session-label.ts:1–9 describes IDs as excluded from every reader-visible surface.”
- **Rationale:** Original-parent identity detail is not an ordinary heading. Preserve sessionHeading
  behavior and avoid reusing its New session fallback for identity context.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed boundary/text changes:** Add apps/web/app/features/ai/ui/session-label.ts to
  Modify for a comment-only clarification: ordinary headings stay New session when untitled; the
  restriction does not forbid explicit identity details/Copy ID. Do not change the helper's runtime
  behavior. Make the UI README invariant say the same. Specify a separate parent-detail formatter
  in the existing status module: available nonblank title, otherwise original ID; unavailable parent
  label plus its known ID. No new formatter file or runtime dependency. Test ordinary heading versus
  untitled-parent detail and preserve the existing ordinary heading suite.

### K07 [egm-style] — Severity: Nit

- **Affected scope:** 597–598.
- **Raw ID:** S9-style-r1-2.
- **Discrepancy, copied:** “without success/retry does not specify which retry behavior is prohibited.”
- **Rationale:** A failed action may be explicitly retried later; automatic retries are the prohibited
  behavior. Clarify the assertions rather than changing the host/action policy.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed replacement:** “Failed/skipped results preserve unread, expose an accessible
  alert/status, do not show a success message, and do not retry automatically.” Explicit later user
  invocation rechecks the usual eligibility after pending clears.

### K08 [egm-style] — Severity: Nit

- **Affected scope:** 354–356 and 509.
- **Raw ID:** S9-style-r1-3.
- **Discrepancy, copied:** “review-operation narration interrupts the implementation instructions.”
- **Rationale:** The owning resolution already records this pass's write scope. Keep future execution
  instructions about actual file owners and approval, not narration/admonition about this session.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed changes:** Remove “This readiness pass itself edits only this design, its
  resolution record, and the generated sitemap after a title/header change.” Keep the following
  architecture/README timing requirement. Replace “Approval-retention cleanup is not an excuse to
  stage unrelated prototype or source files” with “Keep approval-retention cleanup separate from
  prototype and source changes.” No change to governance, status or approval prerequisites.

### K09 [Stage 6 comprehension carry-forward] — Severity: Nit

- **Affected scope:** current 349–356; previously outside the feature resolver's range.
- **Raw ID:** Stage 6 comprehension finding 2.
- **Discrepancy, copied:** “Package owner chain is a project-specific prerequisite that is neither
  defined nor linked elsewhere in the document.”
- **Rationale:** Now that DetailedRange is in scope, make the prerequisite executable rather than
  silently dropping it because these three reviewers did not repeat it.
- **AI Suggestion:** PROPOSE FIX.
- **Exact proposed insertion:** “Start at repository-root README.md and follow the README ownership
  chain for each modified subtree: apps/README.md, apps/web/README.md, apps/web/app/README.md,
  apps/web/app/features/README.md, apps/web/app/features/ai/README.md, and
  apps/web/app/features/ai/ui/README.md. The layout branch additionally uses
  apps/web/app/components/README.md and apps/web/app/components/layout/README.md. These files state
  the owned interfaces, invariants, side effects and verification; root AGENTS.md supplies standing
  rules.” Replace the unexplained package-owner-chain sentence, not unrelated feature text.

### Stage 9 traceability and decision boundary

| Raw finding | Original severity | Work item |
| --- | --- | --- |
| S9-readiness-r1-1 | Major | K01 |
| S9-readiness-r1-2 | Major | K02 |
| S9-readiness-r1-3 | Major | K04 |
| S9-codebase-r1-1 | Major | K03 |
| S9-codebase-r1-2 | Major | K04 |
| S9-codebase-r1-3 | Nit | K06 |
| S9-style-r1-1 | Major | K05 |
| S9-style-r1-2 | Nit | K07 |
| S9-style-r1-3 | Nit | K08 |
| Stage 6 comprehension 2 | Nit | K09 |

Approve/apply, continue without changes, request item-by-item breakdown, or manually conclude this
working review with findings open. No proposed declaration is claimed compiled against the old
prototype, no actual implementation file is modified, and no new review round starts automatically.
The carried unread-family, horizontal-access and broad-rendering findings remain open even if this
nine-item batch is accepted. Applied fixes would not themselves create a clean round.

## Earlier stage records — preserved, not the current approval request

## Current checkpoint — Critic round 2

**Status:** user chose Proceed to Stage 8 without fixes; round-2 findings remain open and no round-2 edits are applied.
Current target: FeatureRange 1–346; blob e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45;
SHA-256 e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be.

The complete round-2 reports are appended to critic_report.md. Three fresh reviewers completed;
there are 3 Major and 4 Nit findings, no Blocker. The structural reviewer has no findings. Round 2
is not clean before any fixes, so the clean streak remains 0/2.

| Raw item | Severity | Open issue |
| --- | --- | --- |
| S7-design-r2-1 | Major | A collapsed settled family has no explicit transitive unread-completion count or accessible attention indicator; execution counts alone cannot distinguish unread descendants. |
| S7-design-r2-2 | Major | Unlimited indentation needs a horizontal-access strategy and a clear success criterion for pointer/keyboard access when indentation exceeds the rail width. |
| S7-design-r2-3 | Major | Per-list limits do not bound background-expanded total DOM; specify workload/responsiveness acceptance and an operational safeguard or a measured, explicit limit/risk decision. |
| S7-style-r2-1 | Nit | Clarify resting branches and the units of the 50-row automatic limit in Goals. |
| S7-style-r2-2 | Nit | Five is a base limit, not a hard initial cap when attention is already present. |
| S7-style-r2-3 | Nit | Reduce defensive Supersedes/process prose to the actionable architecture-scoping instruction. |
| S7-style-r2-4 | Nit | Narrow the new accounting disclaimer to omitted/unpublished usage and member-value coverage. |

**Churn:** S7-style-r2-4 concerns disclaimer prose introduced by approved round-1 F04; reverting
that added prose removes this new wording finding. This triggers the upstream churn pause. It does
not establish that the recorded-token formula is wrong, authorize reverting an approved fix, or
settle the three new Majors. Those need separate evaluation and user-approved scope/wording.

Choose whether to accept the open findings and proceed without fixing them, continue the working
loop despite churn, or return the proposal to drafting. Continuing authorizes preparation of the
next resolution proposal, not silent edits or code implementation. No finding is automatically
accepted as risk, and no further reviewer has been dispatched.

## Archived round-1 proposals and applied resolution

The remainder preserves the original round-1 proposal/approval record. Its applied status does not
mean the new round-2 findings are resolved or the critic loop has converged.

**Target:** `docs/designs/2026-11-22-session-tree-rail.md`, original FeatureRange 1–290.
**Base revision:** `eb1bfa9a425d08cb79550141ea7fbed4ba286c9c`.
**Base SHA-256:** `74755e4724de75b8fb7ff073cf403d3b8c478811c93682fad7db97c147f6f67b`.
Status: resolved — the user approved all eight suggestions and their documentation batch is applied.

Amended target: 666 lines; FeatureRange 1–346; DetailedRange 347–666.
Amended git blob: e49203fab97fad5f00c8fc8a3ca3a4a9f564fc45.
Amended SHA-256: e255ffde8f3a84c90818781576bdc3aac4793c75859a70f3cac71dd0c52b70be.
Applied at the host sample 2026-11-23T11:03:53+02:00. Status proposed is unchanged.

## Scope, grouping and evidence limits

This is the parent resolver's proposal for interactive Stage 7 round 1, not approval or consolidated
design-gate evidence. The three critics returned 11 raw findings: 7 Major and 4 Nit, with no Blocker.
Their full text and original severities are preserved in `critic_report.md`.

The eight work items below group overlap and split the structural aggregation finding into its
separate status/activity/usage obligations. A group's severity is the highest severity actually
reported by a member; no individual finding is downgraded or rewritten. The traceability table
preserves the structural Major versus design Nit disagreement about decision provenance.

All eight suggestions were PROPOSE FIX and the user explicitly selected Auto accept all eight
proposed fixes. Accepted/applied work items: 8; contested: 0; escalated: 0; declined: 0. The original
proposal text below is preserved as the approved change record, not a new request for approval.
F02 also addresses the comprehension Major. Its owner-chain Nit remains outside this feature batch
and open for DetailedRange; that entire section through EOF is byte-identical to the base revision.
Applied fixes do not count as settled findings or a clean re-review. No new review round has run,
no code has changed, and no design/implementation approval is implied.

Parent source inspection established the facts needed for proposed terminology/metric wording:

- `packages/contracts/src/session/index.ts:473–489` defines host interrupted as waiting for approval,
  plan review or a question; it is not an unrelated waiting state.
- `packages/contracts/src/session/index.ts:1490–1498` documents `SessionSummary.usageTokens` as the
  per-conversation four-counter recorded token volume from its own pi.usage model buckets.
- `packages/host-session/src/usage.ts:122–160` is the producer: sum input, output, cacheRead and
  cacheWrite; exclude tool buckets, reasoning as an additional term, cacheWrite1h as an additional
  term, and any extra totalTokens term. A missing/unreadable ledger or no parsable model row is
  absent; recorded zero remains zero. A supplied total can omit malformed ledger rows, so summary
  value coverage is not proof of complete provider accounting.
- The installed pinned `@earendil-works/pi-durable` package is 1.6.0. Its
  `apps/backend/node_modules/@earendil-works/pi-durable/dist/harness/usage.js:3–21` declares UsageDoc
  with fork initial and empty model/tool buckets, and accumulates usage into that conversation's
  bucket. `packages/host-session/src/fork.ts:143–166` delegates the fork to the harness; inherited
  transcript entries are recorded separately from that ledger. This supports cumulative own-ledger
  volume rather than copying the parent's usage solely because transcript history was inherited.

These are source/contract reads, not newly executed runtime, fork, performance or browser tests.

## Prioritized Findings & AI Suggestions

### F01 [egm-design, egm-structural, egm-style] — Severity: Major

**Title:** Define waiting/interrupted and separate expansion from attention.

- **Affected scope:** original lines 48–50, 89–91, 173–180; Goals, CUJs, tree state contract.
- **Raw IDs:** S7-design-r1-1; S7-structural-r1-2; S7-style-r1-1.
- **Discrepancy Description, copied from design:** “Goals and CUJs promise automatic expansion for
  running/**waiting** descendants. The state contract instead specifies running/**interrupted**
  descendants, including interrupted—but not waiting—in automatic overflow attention. These are
  observably different rules unless waiting is an explicitly defined presentation of interrupted
  state. No such mapping appears in the FeatureRange.”
- **Rationale, copied from design:** “A fresh implementer cannot determine which sessions should
  open ancestors or bring otherwise hidden branches into view. The discrepancy affects a central
  user promise: not missing deep worker activity.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** The existing host contract supplies the mapping, but the feature does not state
  it. A human implementer needs this distinction. Preserve the accepted behavior rather than invent
  another host state or contest the comprehension gap.
- **Proposed Edit:** Replace the resting-branch Goal with:

```text
- Keep resting branches collapsed by default. Open branches with running or waiting descendants
  unless manually overridden. Waiting is the display name for host `interrupted` status: awaiting
  an approval, plan review, or question answer. Explicit navigation reveals its path once. Retain
  choices through temporary view changes during the page session and reset them on reload.
```

In Tree state, overflow, and reveal, replace the expansion paragraph with:

```text
Expansion precedence is a new explicit reveal once, then explicit expand/collapse, then defaults.
Running or waiting descendants open ancestor branches by default; own-only running, failure,
and unread completion do not alone expand a branch. Manual collapse survives later activity episodes;
manual expansion survives settling. Background facts update counts, marks, and row baselines only.
Default expansion considers descendant execution state. Overflow attention instead considers each
branch's own and descendant running/waiting states plus the independent unread-completion flag;
a failed state alone does not raise its automatic baseline.
```

Also replace “transitive running/interrupted/unread attention” with “transitive running/waiting/
unread-completion attention” in the following row-limit paragraph. DetailedRange's runtime-field
names do not become a different state because they continue using the canonical host spelling.

### F02 [egm-design, egm-structural; Stage 6 comprehension] — Severity: Major

**Title:** Make the summary simultaneous state counts, not an unspecified combined status.

- **Affected scope:** original lines 118–120, 158–162, 244–245; feature aggregation and summary.
- **Raw IDs:** S7-design-r1-2; status part of S7-structural-r1-3; S6 comprehension finding 1.
- **Discrepancy Description, copied from design:** “The specification promises a textual family
  status and descendant-activity presentation, but does not define how mixed member states become
  that status. For example, it does not determine the summary for a completed lead with a running
  fork, a waiting worker and a failed worker, or a refused member whose run state is unavailable.
  It also leaves unclear whether unread completion is an independent count/indicator or can
  replace the workflow status.”
- **Rationale, copied from design:** “Including the root ‘once’ defines membership, not the
  aggregation rule.” The full original quote and punctuation remain in the raw report.
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** This is a user-visible contract, not just a helper choice. The proposed choice
  below retains a count-based summary and does not add a new single overall workflow status.
  Accepting this suggestion explicitly approves these display semantics; they are not applied yet.
- **Proposed Edit:** Insert a Family aggregation contract subsection before Tree state, overflow,
  and reveal. Its shared introduction and status paragraphs are:

```text
### Family aggregation contract

A display family is a root or branch session plus all its archive-filter-included display
descendants after reattachment and cycle handling. Each member is counted once, even when its row
is collapsed or beyond an overflow limit. The root summary uses that root's complete display family.

The summary has no single derived workflow status. Show simultaneous nonzero member-state counts,
in this order: Running, Waiting, Failed, Stopped, Completed, Idle. These correspond to host running,
interrupted, failed, aborted, completed and idle. Zero counts are omitted. Members without a recorded
run status contribute to a separate status-unavailable count, not an invented idle/failed state.
A host refusal alone supplies no execution state; any separately recorded state remains a fact.
For a completed lead with a running fork, waiting worker and failed worker, show one Completed,
one Running, one Waiting and one Failed count, in the display order above. Add one status-unavailable
member if another member has no recorded state.

Unread completion is an independent reminder, not an execution state, progress measure or replacement
for these counts. Acknowledgement may clear its row reminder but does not change Completed into
another execution bucket. The row's existing own-state/descendant-activity priority is separate from
the summary: an own failed row can retain its Failed mark while the summary also shows running work.
```

If only a subset of F02–F04 is accepted, include only its approved paragraphs under the shared
subsection heading;
do not apply an unapproved metric or display choice as an incidental formatting change.

### F03 [egm-structural] — Severity: Major

**Title:** Define family activity ordering in the feature contract.

- **Affected scope:** original lines 118–120, 145–146, 249–257.
- **Raw ID:** activity part of S7-structural-r1-3.
- **Discrepancy Description, copied from structural:** “In particular, it does not specify which
  activity timestamps determine family order, how mixed descendant statuses produce the textual
  summary, or what recorded usage is summed and how partial coverage is determined.”
- **Rationale, copied from structural:** “Different implementations could satisfy the stated
  architecture while showing different statuses, ordering the same forest differently, or
  reporting different usage totals.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** The later implementation plan contains the timestamp reduction, but a reader
  of the feature contract should not have to infer the visible ordering rule from a build plan.
  This makes the already-selected family activity semantics explicit, without changing scope.
- **Proposed Edit:** Add this paragraph under the shared Family aggregation contract subsection:

```text
Family activity is the maximum of each included member's updatedAt when present, otherwise its
createdAt. These are host timestamps; receiving a frame or expanding a branch does not create
activity. Use that maximum for root and child-branch activity order, with ascending ID to break ties;
apply the root-only stored-pin partition first. Filter-excluded members do not affect this value.
```

### F04 [egm-design, egm-structural] — Severity: Major

**Title:** Name the existing lifetime recorded-token metric and its limits.

- **Affected scope:** original lines 53–55, 158–162, 279–281.
- **Raw IDs:** S7-design-r1-3; usage part of S7-structural-r1-3.
- **Discrepancy Description, copied from design:** “It does not identify which recorded counters
  contribute to the total, whether the counters represent lifetime or latest-run usage, or how
  cache-related counters relate to other token counters.”
- **Rationale, copied from design:** “Calling the number usage rather than cost does not resolve
  those ambiguities.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** The current feed has a named metric; do not reconstruct it from response
  history or sum overlapping subcategories. The inspected pinned usage-document policy provides a
  defensible own-ledger interpretation across forks. Document that interpretation and what summary
  coverage cannot prove rather than hiding the ambiguity with a generic usage label.
- **Proposed Edit:** Add these paragraphs under the shared Family aggregation contract subsection:

```text
Recorded token volume uses each member's published SessionSummary.usageTokens exactly once.
The existing host producer in packages/host-session/src/usage.ts sums input + output + cacheRead +
cacheWrite over parsable model buckets in that conversation's own durable pi.usage ledger. It does
not add tool spend, reasoning again, cacheWrite1h again, or a separate totalTokens field. This is a
cumulative conversation-ledger snapshot, not latest-run usage, unique transcript tokens, progress,
or cost. Repeated context and cache reads can legitimately contribute on multiple model calls;
currently executing work may not yet be reflected in the published snapshot.

The pinned Pi 1.6 usage document starts with empty model/tool buckets under its fork-initial policy.
A fork inherits transcript context, not the parent's usage total merely because it shares history;
its ledger records its own subsequent consumption. Sum the available member values for the included
display family without adding inherited transcript responses again. No new host calculation or
wire field is required.

Coverage means members with a published usageTokens value divided by included family members.
Omit the total when none are available; preserve recorded zero; label it partial when only some
members have a value. Even full member-value coverage is not a claim that provider accounting is
complete, uncorrupted or current: the host can omit unparseable ledger rows and publish snapshots
later. Label the number Recorded tokens, not spending, latest run, progress or unique tokens.
```

### F05 [egm-structural Major; egm-design Nit] — Severity: Major

**Title:** Make alternative trade-offs stand on their own without unsupported attribution.

- **Affected scope:** original lines 272–289.
- **Raw IDs:** S7-structural-r1-1 (Major); S7-design-r1-4 (Nit). Both severities remain unchanged.
- **Discrepancy Description, copied from structural:** “The rejection rationales repeatedly rely
  on ‘the user retained,’ ‘the user omitted,’ or ‘the user chose,’ without linking the decision at
  the point of attribution.” The raw report preserves the original quotation marks.
- **Rationale, copied from structural:** “The general resolution link in Open Questions does not
  clearly identify the evidence for these individual decisions.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** Use concrete technical and scope trade-offs rather than inventing an issue/PR
  citation or treating a general history link as a special exception to the rubric. Keep the
  actual accepted product choices; only their explanatory rationale is revised here.
- **Proposed Edit:** Replace the affected four Alternatives Considered entries with:

```text
- **Fixed-target attachment versus inferred schedule ownership:** attach only when the existing
  target resolver provides a session ID. Creator ownership and unmaterialized targets have no host
  producer. A page-only surface uses less rail markup; inline rows instead support task navigation
  from the workflow, at the cost of a separate schedule budget. Leaf marker/hover behavior avoids
  inventing expandable workflows for schedules alone. Durable ownership stays outside v1.
- **Text summary versus segmented usage bar:** settled, possibly partial/cache-heavy token totals
  are not progress or cost. A bounded segment bar needs attention retention, overflow encoding, and
  accessible interaction. A textual summary keeps the recorded metric without that extra visual
  mechanism or its segment arrays and styling.
- **Acknowledgement here versus a separate change:** the unread reminder is a host fact independent
  of grouping, so keep the same eligible-row action across modes rather than deferring the rail's
  acknowledgement problem. A worker read receipt need not enable structural actions. Reuse the
  existing host operation; a client-local Mark as unread override would desynchronize tabs/reloads
  and invent durable state.
- **Unlimited indentation versus a three-step visual clamp:** full indentation directly shows each
  recorded generation. A clamp preserves horizontal room but merges the visual depth of deeper
  generations. Retain full indentation and test its layout in the narrow rail; keep truncation,
  parent context and keyboard access rather than dropping descendants.
```

Keep the unaffected client-derivation and state-lifetime entries in their original relative order;
these four replacements are not one contiguous deletion of the whole alternatives section. The last
entry also removes the review-dispute wording noted in F08; it does not introduce a depth clamp.

### F06 [egm-style] — Severity: Nit

**Title:** Distinguish transcript navigation from branch expansion.

- **Affected scope:** original lines 101–104, CUJ 5.
- **Raw ID:** S7-style-r1-2.
- **Discrepancy Description, copied:** “Opening a transcript and expanding a tree branch are distinct
  actions here; this compound obscures which is prohibited.”
- **Rationale:** The phrase blocked-open can read as forced expansion rather than blocked navigation.
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** A short replacement prevents a real interaction ambiguity without altering
  archived-worker visibility, navigation eligibility, or read-only rules.
- **Proposed Edit:** Replace “archived leads stay blocked-open while eligible workers remain openable”
  with “archived leads remain visible but cannot open their transcripts; eligible workers remain openable”.
  Rewrap the CUJ paragraph without changing its other statements.

### F07 [egm-style] — Severity: Nit

**Title:** Describe visible-entry limits, not horizontal width.

- **Affected scope:** original lines 253–255, Non-Functional Requirements.
- **Raw ID:** S7-style-r1-3.
- **Discrepancy Description, copied:** “‘Five-row limits bound initial width per list’ uses a spatial
  term for a limit on visible entries.” The original typography is preserved in the raw report.
- **Rationale, copied:** “The caveat is useful, but its terminology makes the rendering constraint
  less precise.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** This is a small correction worth applying: the existing claim is about row
  counts, and unlimited indentation explicitly does not bound horizontal layout.
- **Proposed Edit:** Replace the affected requirement with:

```text
- Five-row limits cap initially visible entries in each list; they do not bound full-roster
  derivation or the total DOM of a deeply expanded tree. No latency or performance-improvement
  claim follows without measurement. Explicit reveal may deliberately produce a large/deep
  rendered path; virtualization is not in v1.
```

### F08 [egm-style] — Severity: Nit

**Title:** Keep review-evidence bookkeeping in the resolution record.

- **Affected scope:** original line 76 and Alternatives Considered lines 288–289.
- **Raw ID:** S7-style-r1-4.
- **Discrepancy Description, copied:** “‘Historical review-evidence completeness remains a separate
  approval concern’ introduces an unspecified process concern.” The full two-location finding is
  preserved in the raw report.
- **Rationale, copied:** “Neither phrase clarifies the feature’s behavior. The first gives no
  concrete approval check; the second repeats the already stated full-indentation requirement.”
- **AI Suggestion:** PROPOSE FIX.
- **Justification:** Historical cycle-01 R06 and this interactive cycle's non-gate status already
  belong to their resolution/intake records. Removing process narration here does not clear them.
- **Proposed Edit:** Delete this sentence from Open Questions:

```text
Historical review-evidence completeness remains a separate approval concern, not a product choice.
```

The overlapping alternative-paragraph wording is removed by the explicit F05 replacement, not a
second conflicting edit. Keep Status proposed and the warning that prototype tests are not proof.

## Traceability and carry-forward ledger

| Raw finding | Original severity | Grouped work item(s) |
| --- | --- | --- |
| S7-design-r1-1 | Major | F01 |
| S7-design-r1-2 | Major | F02 |
| S7-design-r1-3 | Major | F04 |
| S7-design-r1-4 | Nit | F05; structural reviewer independently reported Major |
| S7-structural-r1-1 | Major | F05 |
| S7-structural-r1-2 | Major | F01 |
| S7-structural-r1-3 | Major | F02, F03, F04 |
| S7-style-r1-1 | Major | F01 |
| S7-style-r1-2 | Nit | F06 |
| S7-style-r1-3 | Nit | F07 |
| S7-style-r1-4 | Nit | F08; alternative wording also covered by F05 |
| S6 comprehension 1 | Major | F02, shared unresolved summary semantics |
| S6 comprehension 2 | Nit | Deferred to DetailedRange: owner-chain entry point; no edit proposed by this feature-range resolver |

## Resolution choices and next-round boundary

- Auto accept: approve the eight precise feature-range suggestions, including simultaneous state
  counts and the named recorded-token metric; the parent merges overlapping insertions, applies one
  coherent document batch, records the new revision/ranges, and leaves prototype code untouched.
- Continue / no changes: apply no target edits and carry the findings as open, not accepted risks or
  successful fixes unless the user explicitly makes such a disposition.
- Interactive breakdown: discuss F01–F08 one at a time and collect decisions without editing during
  the walkthrough; apply only the final accepted batch afterward.
- Comments/custom instructions can accept, reject, contest or revise specific suggestions.

No subsequent critic round runs without explicit human continuation after the resolution handoff.
Round 1 was not clean before fixes; its clean streak is 0/2. Applied edits would not count as settled
findings or a clean review. The working-loop cap is five rounds and the upstream churn rule applies.
