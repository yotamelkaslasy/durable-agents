# Stage 5 — Initial Zoom Out (cycle 04)

Reviewers: `egm-zoom-out`, `egm-inventive-catalyst`. Target: full file, 479 lines.
Raw: 1 Blocker, 8 Majors, 6 Nits.

## Verdict

The cut is narrower and the altitude is better than cycle 03. The read-only row reuse is the one
genuinely minimal idea. The remaining problems are structural: the record still spends most of its
length closing defects inherited from the prototype frame, and it hides running descendants without
an in-tree signal. The design is not yet a cheap answer to "show me my forks".

## egm-zoom-out

### Z1 — Blocker — The document has not solved its root problem; it is a fourth revision of its own frame

The record presents itself as a clean lineage cut. Its own evidence says otherwise. The umbrella
failed seven cycles; lineage cycles 01-03 failed too. Most of this record's rules close cycle-03
items (`parentTitle`, reveal, state hooks, row/kind, tree props, Show more cap, heading collisions).
They are closure rules, not architecture. Under the zoom-out standard a design must solve the root
problem in the simplest possible way. When the frame keeps regrowing defects, the structural fix is
to change the frame, not to specify another 479 lines inside it. Decide before the weeds: either
approve a narrower cut whose frame is "open forks in the workspace without drag", or park the
grouping and close the root problem inside the shipped modes. The record also never says which frame
it replaces the umbrella with; "evidence only" describes role, not supersession. Either give lineage
a `Reviewed:`/`Supersedes` lineage or state plainly that it is design 1 of a split.

### Z2 — Major — The Problem does not name the cost or the competing path

The Problem says a reader "has to open sessions one by one", but never shows how often that happens
or what it costs. The header already renders title lineage and the row already carries a fork mark.
All six CUJs leave tree mode: "the reader expands manually" (#5) and "open a workspace mode" (#6).
Tree mode is a read-only, five-row-per-list browse surface the reader leaves whenever they act. That
cost belongs in The Problem, not only in Risks. The competing path is a "show forks under their
creator when expanded" rule in Workspace Tree, reusing `deriveGroups` and keeping every row action,
drag and pin. The design does not evaluate it.

### Z3 — Major — The plan rewrites the prototype rather than reusing it

The plan deletes six exported helpers and the summary, schedule and worker branches, then re-derives
inclusion from scratch. `session-tree.ts:163-199` already owns inclusion, owner walk and cycle
breaking, about 60% of what the new model re-specifies. `isIncludedNonSubagent`, `owningNonSubagent`
and `breakCycles` exist today. The plan should say, file by file, which helpers are kept as they are,
which keep one named change, and which are genuinely new. It currently says "replace" for two UI
files and "reuse" for the row without such a list. The CSS and `use-session-list-watermarks.ts:224-273`
already implement "base 5, +5, Show less"; the design drops the `Infinity` arm and Show less, then
re-implements the rest twice with two new records and a sentinel key.

### Z4 — Major — Speculative field and prop surface

`parentTitle` is defined only when the drawn parent is the recorded parent; that is a drawing fact
the hover card can derive from `node.parentId` versus `node.session.parentId`. `workspaceName` feeds
the hover card only and can be derived at the call site. `familyUpdatedAt` exists only for a sort.
The `ChatSessionTree` props list 15 callbacks the read-only rows never render; passing unreachable
callbacks lets a later reader restore an action without noticing. Either pass only the callbacks the
row can reach or say why all 15 pass through. The stated justification for `container="div"` — the
hover action reveal — is dead because every tree row is read-only.

### Z5 — Major — New type system for the same three states twice

`kind: "lead" | "fork"` is the derivation's view. The row separately derives "Worker" from
`session.role === "worker" || lineageKind === "subagent"`. The prototype already has `nodeKindOf`.
This design forks it into `kind` plus a separate `role` display fact. That is the unresolved cycle-03
B08. A single `SessionTreeNodeKind` that includes `"subagent"` cost nothing in the prototype and
would remove the tag/readOnly split from the design.

### Z6 — Major — The disclosure contract is stated as code, not as a product rule

The design calls the tree "a disclosure list, not an ARIA tree", then gives V2 a `within(...)` query
with no container name. A fresh implementer cannot write the test from the document. Either mount a
real `aria-*` tree role or state the disclosure contract as a product rule and give the container its
label. The `SESSION_TREE_ROOT_LIMIT_KEY` sentinel is a workaround for a key type; a nested-list key
could be a tuple or a separate map. The limit state belongs next to the folder state, not in the
renderer.

### Z7 — Major — The rejected alternative that matters is rejected for the wrong reason

The "reuse the workspace tree" alternative is dismissed with "a lineage view needs parent edges".
`deriveGroups` already has the session list per group and each `SessionSummary` carries `parentId`.
Adding edges under a group is about 10 lines, not a new mode. The alternative is not reachable with
today's code because the registry partition is one level deep and a cross-workspace fork has no
folder home; the record should say that and decide it.

### Z8 — Major — Every accepted cost is a future design's obligation

"a later design can add worker rows", "a later design can cap depth", "that design owns the D12 and
README edits". The design calls itself incomplete on three axes (no workers, no attention, no search
reveal). One concern per cut, not one surface per cut.

### Nits

- **Z9** — The Overview points at parked documents no current section needs; fold the history into
  Risks or give it a "Prior evidence" heading. (Nit)
- **Z10** — Phase 3 prescribes README maintenance at byte level and cites line numbers that will
  drift; route to the README instead. (Nit)

## egm-inventive-catalyst

### I1 — Major — Hiding running descendants without an activity signal

The design treats "collapsed by default" and "show active work" as mutually exclusive, so it drops
the summary and active-work surfacing. But the summary design exists only to answer "is there running
work deep in the tree", and it depends on this lineage design. The result: a running fork on a
collapsed branch is invisible, and `familyUpdatedAt` is computed but unused. The complaint has moved
from "rows are flat" to "the tree may also hide activity", with no bridge. The same cut size can keep
the row mark honest: when a hidden descendant of a collapsed node is running or unread, pass the
existing `subagents` argument to `resolveSessionRailMark` as that descendant's summary instead of
`undefined`. No new vocabulary, no second attention predicate, no save/restore logic. If that is too
much for v1, mark the ordering rule as deliberately deferred and say CUJ 4's "collapse survives
navigation" is the trade-off being paid. The row mark's precedence table was built for direct
subagents and needs a note. Add one V3 assertion.

### I2 — Nit — V1.7 and V1.8 contradict the anchored expansion rule

Ancestors "stops at a root or a repeat", but Attachment and the cycle rule can make a root that still
has a `parentId`. The walk can never see a root, and once it reaches a cycle the visited set cuts it
on the next repeat. "The active path's ancestors" can still contain a child whose own root was cut.
Make `ancestorIds` terminate on the same cut rule as the tree: stop at the first node whose drawn
`parentId` is undefined. Add a V1 case for "active node inside a cut cycle".

### I3 — Nit — "Accepted v1 cost" hides a removable failure path

The design gives up search reveal because it would need a second navigation signal. The renderer
already has a deterministic signal: `activeSessionId`. A row that reacts to a changed
`activeSessionId` once, then removes itself, would open the path without a second navigation store.
Note it as the follow-up with an exact home (`ChatSessionTree` keyed on `activeSessionId`). The reason
is scope, not impossibility. The later cut needs a "once per id" guard so a route change does not
re-expand a branch the reader just collapsed.

### I4 — Nit — Tree mode runs work it throws away

`deriveGroups` and `useSessionListWatermarks` keep running in tree mode even though the tree reads
neither. That keeps workspace modes unchanged through shared state, but it re-sorts the roster and
writes watermark state for rows that are not rendered. Keep the watermarks mounted and memoize
`deriveGroups` behind `useMemo` keyed on the roster and view options, or call it only in workspace
modes. Check that watermark behaviour is unaffected; the README scoping sentence already says
watermarks only rise in workspace modes. A cache must be keyed correctly or it will serve stale
groups.

### I5 — Nit — Read-only tree rows and expansion bump into each other

Every tree row is read-only, including forks a workspace mode can rename, archive and fork. The
navigation view is the most natural place to continue a fork chain, and the action is absent. Fold
this into I1's row mark rather than adding a new action set; the actions stay deferred. A fork-only
action now would reopen the actions review that failed three cycles.

## What holds

- The cut is narrower; the read-only row reuse is the right minimal move.
- Removing `SessionTreeReveal`, the render-phase adjustment and the watermark helpers is a real
  deletion proposal.
- Cycle cutting, missing-parent promotion, and the README/architecture boundary are sound.
- The cycle-02 mechanical blockers are closed.

## Corrections

- The design's "no active-work reveal" is an explicit Non-Goal, but the summary design depends on
  this lineage design and names active work as its primary goal. The split plan should say which
  design owns the umbrella's Problem bullet 2.
- The summary design says it requires the approved lineage design, but the lineage model inherits
  none of the count fields the summary will need (`familyForkCount`, `familyHasActive`). Fixing that
  during approval avoids a second model rewrite.
