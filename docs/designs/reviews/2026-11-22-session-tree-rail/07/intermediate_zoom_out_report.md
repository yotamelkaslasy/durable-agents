# Stage 8 — Intermediate Zoom Out

Reviewer: `egm-zoom-out`. Full file 1-524; Stage 5-7 reports in context.

## Verdict

The smaller v1 solves the root problem in the simplest shape so far. It is not at the contract bar:
the acknowledgement round-trip has no observable outcome, `directoryCurrent` is the wrong authority
for membership, the "client-only" claim is asserted rather than audited, and disclosure has no
page-lifetime statement across grouping switches. Two interactions are over-built: four-part
expansion state and two orderings over the same activity fact.

## Findings

### Z1 — Blocker — Acknowledgement has no observable outcome

Acknowledgement, V2, Non-Goals. `markSessionRead` calls `acknowledgeRun`, draws the rail-wide refusal
on `failed`, and does nothing on `ok`; `ok` and `skipped` are indistinguishable. The design claims a
host-published summary republishes `completionUnread` but names no frame (`client.tsx:92` exposes
`sessions`). Add a V2 test that the action disappears after a roster revision with
`completionUnread: false`, and state that this is the whole acceptance.

### Z2 — Major — The parent index is recomputed

`ChatSessionList` already computes `indexByParent(sessions)` unconditionally (`:142`); the model
re-indexes the same `parentId`. Pass the existing index or state why a second pass is cheaper.

### Z3 — Major — Disclosure does not survive a grouping switch

The hook is component state; switching to Workspace and back drops expansion. The design says "page
session" but not that a mode switch clears it. State the property, or derive expansion from the
route's `ancestorIdsOf` and drop the pending path.

### Z4 — Major — `directoryCurrent` is the wrong authority

`directoryCurrent` is a freshness fact; `listed` means a roster arrived. A stale-but-listed roster
never prunes, and a page-only target never clears. Use `listed ? new Set(sessions.map(id)) : null`,
or drop the prune sentence and let pending reveal self-heal.

### Z5 — Major — The summary and active ordering duplicate the same fact

Per-status counts and `familyHasActive` both encode activity. Keep counts and drop active ordering,
or keep active ordering and limit the summary to unread/forks/workers/schedules.

### Z6 — Major — "No host/wire/storage change" is not audited

`directoryCurrent`, `acknowledgeRun` and schedules cross the client seam. The model's `parentLabel`
needs the full roster; the roster may be paged. Cite the feed and state paged lineage is out of scope.

### Z7 — Major — The header `ChatSubagents` tree is not addressed

The header already renders the open session's delegation tree. State that it is unchanged and that
Session Tree is a second navigation surface, or compare them in Alternatives.

### Z8 — Nit — Menu composition

State: Group by (3 radios), one separator, Filter sessions (3 radios); no Order by block. This is
the minimum V1 can test.

## Carried-forward

- The route reveal owner is right.
- Six radios/one separator is correct but under-specified.
- `resolveSessionRailMark` stays three-argument; summary/status separation holds.
- Deferring segments/tokens/pins is correct.
- `deriveGroups` unchanged is the right leaf.
