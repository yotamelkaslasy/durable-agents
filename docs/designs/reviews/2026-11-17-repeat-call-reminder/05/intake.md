# Review intake — the repeat-call reminder at 3, 5 and 8 calls (cycle 05)

## Request

- Invocation: `/egm-review @docs/designs/2026-11-17-repeat-call-reminder.md`, followed by the user's
  direction to ask the decision questions, answer them, and resolve the cycle. The user answered four
  questions on 2026-11-17: keep the single-slot chain; accept the compaction loss with a trigger; keep
  the copy verbatim; keep only a constructor test seam for the thresholds.
- Argument text: `docs/designs/2026-11-17-repeat-call-reminder.md`.
- Request timestamp: 2026-11-17T12:08:29+02:00 (Asia/Jerusalem).
- Parent session (review orchestrator / author): this durable-agents session, model
  `deepseek/deepseek-v4.1-flash-1017`
- Permission preset: `auto`
- Effective cwd: `/home/you/Projects/durable-agents` (repository root; required for definition
  discovery)

## Why a fifth cycle

`docs/designs/README.md` §Review gate gives a design one cycle unless the user directs another. The user
directed this one by asking for the decision questions and answering them, which the parent applied
with cycle 04's deferred rows (CR4-1 through CR4-14 and N1–N10). Cycle 04's reports were not given to
any reviewer in this cycle.

## Target revision

- Target: `/home/you/Projects/durable-agents/docs/designs/2026-11-17-repeat-call-reminder.md`
- 579 lines; SHA-256 `718dd4809534f7344f74901772032a0bf9caf3b48402ceacd54d59735208a417`
- Git state: untracked working-tree file (`?? docs/designs/2026-11-17-repeat-call-reminder.md`); there
  is no committed revision to diff against.
- Header at review time: `Status: draft`, `Date: 2026-11-17`, `Author: Yotam Elkaslasy`.

## Decisions applied in this revision

| Question | Answer | Design change |
| --- | --- | --- |
| Detection shape | Keep the single-slot consecutive chain | Non-Goals owns the mixed-progress miss and names the successor row / HERM-2 as the reopen condition. |
| Compaction | Accept the window-scoped loss, name a trigger | The Risk bullet says the required-context guard re-injects only allowlisted texts and names the log observation that reopens it. |
| Copy | Keep DSH's copy verbatim | The copy block is unchanged and marked user-confirmed; the poll cost stays accepted. |
| Options seam | Keep only a constructor test seam | `HostToolsOptions.loopHygiene`, the error class and the validator are removed; `LoopHygieneOptions` remains a constructor seam; the harness still exposes the orchestration hooks and the instance. |

## Preset

`uninterrupted` (consolidated report with all review rubrics), selected without an interactive preset
gate, as cycles 01–04 did.

## Semantic split

- Boundary header: `## Detailed Implementation Plan` at line 401.
- `FeatureRange` = lines 1–400 (Overview through Alternatives Considered).
- `DetailedRange` = lines 401–579 (Detailed Implementation Plan through Risks and Mitigations).
- No ambiguity: exactly one candidate header.

## Dispatch path

- Tool: `subagent` (definition dispatch), one call per reviewer, flat swarm, `maxDepth` 1.
- Definition ids resolved from `/home/you/Projects/durable-agents/.agents/agents/<id>/agent.md`.
- Each prompt begins with `Mode: REVIEW`, then Goal, Target (absolute path + line range), Standard
  (absolute path, only where the stage names one), Conventions, Sources you may read (absolute paths),
  and the return-format instruction.
- Read-only control applied by the host to every reviewer: exactly `read`, `list_files`, `glob_files`
  and `grep_files`. No reviewer has write tools, shell or `subagent`; every report below is the parent's.
- No EGM report is written at the repository root.

## GoldfishContext

Step 1.3 rule applied to the target: it carries one Markdown link, `](../roadmap.md)`, which resolves
inside the working directory and exists. Nothing needed approval and nothing was left out.

- `/home/you/Projects/durable-agents/docs/roadmap.md`

Passed to every stage except Stage 6, which reads the document alone. Additional named sources:

- `/home/you/Projects/durable-agents/AGENTS.md`
- `/home/you/Projects/durable-agents/docs/AGENTS.md`
- `/home/you/Projects/durable-agents/packages/AGENTS.md`
- `/home/you/Projects/durable-agents/docs/architecture.md`
- `/home/you/Projects/durable-agents/docs/designs/README.md`
- `/home/you/Projects/durable-agents/docs/reference/dsh/tool-pipeline.md`
- `/home/you/Projects/durable-agents/packages/host-tools/README.md`
- `/home/you/Projects/durable-agents/packages/host-tools/src/README.md`
- `/home/you/Projects/durable-agents/packages/host-tools/src/index.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/index.test.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/file-observation.ts`
- `/home/you/Projects/durable-agents/packages/host-tools/src/code-mode-results.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/admission.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/conversation-context.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/submit.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/submit.test.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/queue.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/queue.test.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/instruction-policy.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/instruction-policy.test.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/provider.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/continue.ts`
- `/home/you/Projects/durable-agents/packages/host-session/src/index.ts`
- `/home/you/Projects/durable-agents/packages/host-session/README.md`
- `/home/you/Projects/durable-agents/packages/host-session-view/src/present.ts`
- `/home/you/Projects/durable-agents/packages/client-transcript/src/layout.ts`
- `/home/you/Projects/durable-agents/packages/client-transcript/src/layout.test.ts`
- `/home/you/Projects/durable-agents/packages/client-chat/src/ui/chat-context-row.tsx`
- `/home/you/Projects/durable-agents/packages/client-chat/src/ui/chat-context-row.test.tsx`
- `/home/you/Projects/durable-agents/apps/backend/src/open/tool-surface.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/open/runtime.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/open/schedule.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/host.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/tools/test-harness.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/tools/pi-write-admission.test.ts`
- `/home/you/Projects/durable-agents/apps/backend/src/subagents.ts`

Not named because no reviewer can reach them: the external DSH checkout, git objects, and the sweep
record the target cites (removed from the tree on 2026-11-15; lives at commit `8e00a46`).

## Pre-review working-tree status

`git status --porcelain` at intake:

```text
 M docs/designs/2026-11-17-lsp-diagnostics-navigation.md
 M docs/designs/SITEMAP.md
 M docs/roadmap.md
?? docs/designs/2026-11-17-repeat-call-reminder.md
?? docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/02/
?? docs/designs/reviews/2026-11-17-repeat-call-reminder/
```

The modified files and the lsp review folder are other sessions' concurrent work. This cycle writes
only inside `docs/designs/reviews/2026-11-17-repeat-call-reminder/05/`.

## Reviewer roster and wait outcomes

Ten reviewers across five stages; no stage exceeds the fan-out limit.

| Stage | Reviewer id | Standard | Wait outcome | Child session |
| --- | --- | --- | --- | --- |
| 5 Initial Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled, report returned | `4b4242d5-7bba-4877-9a6e-bfba113103ac` |
| 5 Initial Zoom Out | `egm-inventive-catalyst` | none | settled, report returned | `2b43b810-9e0a-4001-b8bd-3b750315a5d9` |
| 6 Comprehension | `egm-comprehension` | none | settled, report returned | `21ebdd58-6d56-4586-ba4f-04b2533935b5` |
| 7 Critic | `egm-design` | `feature-spec-standard` | settled, report returned | `05817a8f-8349-42a1-a62e-e14dfc6b16c7` |
| 7 Critic | `egm-structural` | `feature-spec-standard` | settled, report returned | `4ed97f3c-20a5-408e-b735-7a3b188e6176` |
| 7 Critic | `egm-style` | none | settled, report returned | `5930d118-e943-4380-96ed-7e726d382ea1` |
| 8 Intermediate Zoom Out | `egm-zoom-out` | `zoom-out-standard` | settled, report returned | `c1bb20a6-0158-4266-8a75-a210ea8435c1` |
| 9 Implementation Readiness | `egm-implementation-readiness` | `implementation-readiness-standard` | settled, report returned | `6f35a4db-9282-4594-95da-093f14bd7163` |
| 9 Implementation Readiness | `egm-codebase-details` | `implementation-readiness-standard` | settled, report returned | `968349b0-5130-4c79-a039-76a9dee8a459` |
| 9 Implementation Readiness | `egm-style` | none | settled, report returned | `acf4d211-4a9b-4c0b-81d9-fe6c135af2b9` |

## Deviations, retries and not-run rows

- **No retries and no `not run` rows.** Every reviewer settled on its first dispatch and returned a
  complete report; no wait timed out; no target or standard was reported inaccessible.
- **Stages 5–7 ran concurrently**, so the Stage 7 reviewers read the target and their sources rather
  than the Stage 5 or 6 reports. Stage 8 read this cycle's Stage 5–7 reports, as the stage requires;
  Stage 9 was not given them.
- **One reviewer lookup failed, not the tree.** `egm-inventive-catalyst` reported
  `packages/host-session/src/provider.ts` missing; the file exists and `provider.ts:396` is the
  `submitText` call the design cites. The failed lookup does not affect its findings.
- **Two reviewer position claims were reversed by the parent and are not carried.** The Stage 5
  reviewer's "the reminder arrives before the result" is wrong: a mid-run write is placed at the
  postTools boundary after the tool results (`pi-write-admission.test.ts`). The structural reviewer's
  "the Risks section is outside the reviewed range" is a review-mechanic observation, not a document
  defect; it read the whole file.
- **The external DSH checkout, git objects and the 2026-10-26 sweep record are unreadable to every
  reviewer**, so the copy's provenance and the sweep's rules remain unverified in this cycle.
- **Parent-verified claims.** The parent checked the postTools placement, the inner-to-outer splice
  (`index.ts:733`, `:962-990`, `index.test.ts:597/:862-865/:1737-1742`), `admitNotice`'s key
  (`conversation-context.ts:336`), the harness exposure (`test-harness.ts:91-117`), the presenter's
  fall-through (`present.ts:2825`) and the reset's synchronous map delete. It did not run the test
  suites.
- **The Stage 8 reviewer recommends rejecting the feature at this altitude.** The consolidated report
  records the recommendation as contested: it removes D1's reader row and the user-confirmed scored
  copy, and re-opens the detector shape kept in this revision.
- **The Stage 9 readiness reviewer's first blocker (the reminder cannot commit mid-run) is reversed.**
  A mid-run write is placed at the postTools boundary after the tool results and before the next request
  (`pi-write-admission.test.ts`); the residue, the harness never calling `submitText`, is CR5-1.
- **The Stage 8 reviewer did not read `pi-write-admission.test.ts`**; it accepted the parent's
  placement reversal on the parent's word. No reviewer ran the suites.

## Post-review status

`git status --porcelain` after Stage 9:

```text
 M docs/designs/2026-11-17-lsp-diagnostics-navigation.md
 M docs/designs/SITEMAP.md
 M docs/roadmap.md
?? docs/designs/2026-11-17-repeat-call-reminder.md
?? docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/02/
?? docs/designs/reviews/2026-11-17-lsp-diagnostics-navigation/03/
?? docs/designs/reviews/2026-11-17-repeat-call-reminder/
```

Outside this cycle's folder the differences are the other sessions' concurrent work (the
`lsp-diagnostics-navigation` design and its second and third cycles, `SITEMAP.md` and `roadmap.md`). The
target is byte-identical to the intake revision (`718dd48…08a417`). This review wrote nothing outside
`docs/designs/reviews/2026-11-17-repeat-call-reminder/05/`, and no EGM report was written at the
repository root.
