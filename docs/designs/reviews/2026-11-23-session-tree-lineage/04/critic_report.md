# Stage 7 — Critic Review (cycle 04)

Reviewers: `egm-design`, `egm-structural`, `egm-style`. Target: FeatureRange lines 1-311; design and
structural reviewers read the whole file to reach the standard sections. Raw: 4 Blockers, 17 Majors,
9 Nits.

## Verdict

The cut is precise and the alternatives are real trade-offs. The failures are internal: the Risks
section records accepted scope rather than mitigations, the umbrella's split plan contradicts this
cut's scope, the "client-only" claim is strained by the menu/header changes, and the row-contract
reuse is not neutral for `subagents`. The structural frame is otherwise compliant.

## egm-design

### D1 — Blocker — Risks records accepted scope, not mitigations; the blind spot is unbounded

All seven risks either restate a Non-Goal ("Accepted") or describe an unmitigated limit. None names a
client-side safeguard. The terminal risk is mis-described: the design drops every `origin ===
"subagent"` row, so no worker is ever rendered. With no worker rows, no active-work auto-open and no
search reveal, a reader in tree mode cannot discover a live worker from the rail. Every lead/fork row's
mark reports only its own run because the tree passes no `subagents`. The design's own V2 proves the
worker is absent. **Recommendation:** either pass the existing `subagentsByParent` count to the row
mark and card (and remove "no worker visibility" as a risk), or bound the risk explicitly and make the
README invariant say delegated work is invisible in tree mode.

### D2 — Major — "Nearest included ancestor" recreates the false parent the tree avoids

Under `show`/`default`, a non-archived fork whose recorded parent is archived is promoted to the
nearest included ancestor, often the grandparent lead. The row renders under a session that did not
create it and `parentTitle` is undefined, so the hover card loses the lineage precisely when it
matters. The prototype kept the recorded parent label and printed "Parent unavailable" for missing
summaries. The design also does not say what happens to open branches when the archive filter changes:
`overrides` is keyed by session id and outlives roster revisions. **Recommendation:** keep the
recorded parent's heading as a separate field and print "Forked from {recorded}" even when the drawn
parent differs; state the filter-change effect in one sentence.

### D3 — Major — The walk is asymmetric for hostile rosters; "deterministic" is asserted, not shown

The cycle rule cuts only when a walk revisits a node. In A→B→C→B, the walk from A repeats B and the
cut ends A's walk, while the attachment rule also says "a self-parent is a root". The design does not
say which fires first. The prototype's `breakCycles` runs globally over the resolved parent map
before building the tree. V1 case 5 covers only a two-node cycle. **Recommendation:** specify the
algorithm as an ordered list, resolve all parents first, run the cycle cut over the resolved map, then
build children. Add cases for a fork entering a cycle from outside, a self-parent fork, and a chain
crossing a worker into a cycle.

### D4 — Major — "No row-action change" is contradicted by the reused row contract

The design says tree rows pass no `subagents`. Absence is not neutral: the row still calls
`resolveSessionRailMark(session.runStatus, session.completionUnread, subagents)` and the hover card
skips the "N subagents" line. Either the tree loses a fact every workspace row shows, or it passes
`[]` and silently excludes delegated activity. The "no row-action change" claim holds only for the
menu. V3's `role: "worker"` case is also unlabelled: nothing in the host writes `role: "worker"` with a
non-subagent `origin`. **Recommendation:** state exactly what the tree passes for `subagents` and
justify it; cite the host writer for the role case or drop the assertion.

### D5 — Major — Scalability and the eager recursive model are asserted, not evidenced

The design builds the whole forest on every `deriveSessionTree` call and renders an overflow `<li>` in
every open list. The predecessor carried concrete fixtures (2,000-session chain, 200 roots/depth-50)
and a browser check. This cut removes them and replaces them with "O(n)" and "no depth clamp". The
"rendering is bounded" claim is incomplete because a deep active path opens every row on first paint.
**Recommendation:** restore at least one fixture with a recorded assertion; state the first-paint
bound for the open active path.

### D6 — Nit — V4 omits the first-paint/codec proof

`view_options=session-tree.updated` is already accepted by the codec, and V4 covers only switching
tree→workspace. Nothing asserts that a persisted pair seeds tree mode on first paint. Name the test
that owns it in V6.

### D7 — Nit — "No effect" is an internal correctness claim

The sentence "No effect, no render-phase adjustment and no reveal signal exist" is precise but aimed at
the umbrella author. State the invariant: expansion is a pure function of the overrides and the active
id, so no post-render sync is possible.

### D8 — Nit — The umbrella's Split plan is now wrong

The umbrella's paused Split plan says design 1 includes "route/search reveal, worker read-only rows,
and the exact D12 qualifier". This cut drops search reveal and the D12 edit. The design does not say
which scope is authoritative. Add a one-line Relationship section stating what the Split plan should
read, or amend the umbrella.

## egm-structural

### S1 — Blocker — Scope contradiction with the umbrella record

The umbrella's Split plan says design 1 carries "route/search reveal" and "the exact D12 qualifier".
This record's Goals, Non-Goals, CUJ 5 and V2 say the opposite, and line 14 calls the umbrella "evidence
only". The record never says it supersedes the split description. A fresh reader cannot tell which
scope is authoritative.

### S2 — Blocker — The declared scope contradicts the client-only constraint

Hiding `Add workspace` and dropping the `Order by` group changes the view-options menu and the rail
header, which is shared UI chrome, not a tree-only change. The record asserts "Workspace modes keep
eight radios" but never states that the Session Tree header is the only one that changes, nor that the
choice between Group by and Order by is recovery-safe. V6 omits `view-options.test.ts` from the
workspace regression set even though the menu composition changes. The Risks section does not cover
the menu/header failure modes.

### S3 — Major — "Records" idiom leaks into the structural contract

`SessionTreeNode.parentId` is "the resolved parent in the rendered forest; not the recorded
`parentId`", reusing one name for two different edges. The attachment rule says "the same roster always
yields the same roots" but never specifies the drawn edge when the recorded edge is cut. The contract
is not reproducible from the document alone.

### S4 — Major — State lifetime is stated in two places that disagree

Ownership and NFR say the tree state lives only in `ChatSessionTree` and is discarded on unmount. The
Expansion rule says a collapse survives navigation because the override wins, and the active path is
read from `activeAncestors.has(id)`. That requires the active id's ancestors to be passed in, but the
props block does not name an active-ancestors prop. The "two local records" claim is incomplete; a
fresh implementer will hit the missing prop.

### S5 — Nit — Phase plan mixes test suites

Phase 2 names row and menu assertions under the list suite; V3 and V4 are not cross-referenced to a
phase. The phase-to-verification trace is loose.

### S6 — Nit — Verification loses the umbrella's nonzero-test baseline

The umbrella required whole-file runs and a nonzero-test audit. V1-V4 restate behaviours without a
"count of selected tests is nonzero" guard. A skipped suite could pass silently.

## egm-style

### Y1 — Blocker — "Evidence" is an uncalibrated protocol label

The Overview calls the umbrella and the prototype "evidence" and "not evidence". The umbrella is a
paused, unapproved `proposed` draft and its own text says it "is not a candidate for approval as one
unit"; the prototype is "not evidence for this plan". The word claims authority the sources do not
support. **Recommendation:** say what each source contributes: the umbrella is paused and its rejected
scope is in Alternatives; the prototype is unapproved and this design replaces it.

### Y2 — Major — "failed three review cycles" and "second recurring Blocker" are review-process counts

The Alternatives section attributes failures to external review cycles without citing the review
folder. "Second recurring Blocker" is a process count with no reader decision. Cite the folder or
rewrite as the three unresolved contracts (acknowledgement, active-work open, hover-card content).

### Y3 — Major — "no row-action change" is wrong as written

The same document says a lead/fork with `role === "worker"` renders the Worker tag. Under the
origin-based derivation that row is included and read-only, so its rendering differs from workspace
rows. Replace with "No `chat-session-row.tsx` edit; the row's existing `readOnly` branch renders Copy
Session ID only" and add the `role === "worker"` case to V3 as confirmed behaviour.

### Y4 — Major — "Known ancestry" and "no invented edges" are uncalibrated

"Known ancestry" implies provenance the model cannot distinguish; absence from the roster is
indistinguishable from any origin. "No invented edges" is unmeasurable. Replace with the rule: parents
end the walk when absent from the roster.

### Y5 — Major — "accepted v1 cost" and five "Accepted" labels are undefined

"v1" is not defined in this document. The Risks section repeats the same acknowledgement five times.
Drop the labels; keep the caveat bodies only where they add a new operator fact.

### Y6 — Major — The D12 argument is repeated four times

The "no `docs/architecture.md` edit / D12 stays true" claim appears in Overview, Non-Goals, Alternatives
and Risks. Scope it to the exact clauses and cite where the text lives. Consider whether a design that
narrows D12's surface should qualify D12, as the umbrella proposed.

### Y7 — Major — "the tree reads neither" contradicts the state claim

The Ownership section says the tree reads neither `deriveGroups` nor the watermarks, while the NFR
says the tree unmounts and loses its state. The design never says whether per-list limits reset on
archive-filter changes or roster revisions. Add the invalidation rule and a V2 case.

### Y8 — Major — V4's "six menuitemradio" is order-independent

If the `Group by` and `Filter sessions` labels also carry `role="group"`, the count is unaffected but
the structure is under-specified. Assert the accessible structure (two radiogroups) or the label
sequence.

### Y9 — Major — The `container="div"` hover-reveal claim is unverified

The row's `container="div"` wrapper "keeps the existing `group/menu-sub-item` hover reveal". The
workspace reveal is scoped to a `li`/`.rowLine` element; under `div` it may leak to the parent row on
child hover. State the expected scope and assert it, or flag it as unreviewed.

### Y10 — Major — Behaviour appears five times and drifts

Overview, CUJs, Verification, Risks and the README quote repeat the same behaviour. The repetition is
the dominant source of bloat. Collapse to pointers; keep one normative statement per behaviour.

### Y11 — Major — "drawn parent" is undefined

Ordering and Parent title use "drawn parent" without a Terms definition. Add it to Terms.

### Y12 — Major — Rationale is separated from the rule

The "no worker rows, no root summary, no active-work reveal, no search reveal" rule is 40+ lines from
its rationale. Move the rationale next to the rule.

### Nits

- **Y13** — "session ids are UUIDs" is not a contract; say "UUID-formatted by contract" or cite.
- **Y14** — "included" is defined circularly ("passes the archived filter"); define it as "a lead or
  fork admitted by the archived filter".
- **Y15** — "CUJs" is not expanded at first use; use "Critical User Journeys (CUJs)" in the heading.
- **Y16** — "without a depth clamp" is under-defined; say "no maximum depth applied".
- **Y17** — "No effects" is aimed at the umbrella author; state the invariant for the fresh reader.

## What holds

- The header, H2 order, status and Markdown syntax are compliant.
- The alternatives are genuine technical trade-offs, not maintainer deferrals.
- The read-only row reuse is the one genuinely minimal idea; the contract-level facts (owning types,
  menu arithmetic, empty-state copy, README sentence) check out.
- The cut's precision and plain prose are above the cycle-03 revision.

## Corrections

- The design reviewer read all 479 lines despite the stated 1-311 scope; its findings are about the
  whole document and are reported as such.
- The style reviewer's "No style blockers" sentence conflicts with its own [Blocker] label; the
  Blocker is counted.
