# Affected-file and link map — frozen cutover allowlist

Frozen source: `docs/roadmap.md` blob `63535bb29e7830d33bb794500a06e65ff042c54b`, last-changing
published commit `b3b1a088b5b4d8e74467b2b1100fb7df63267811`. Rechecked 2026-11-19 evening, Asia/Jerusalem:
the working-tree blob still matches; `HEAD` is `a09d495e6f44bfd76ec549814dba0a39db854f75`. Gitea
inventory at the same time: `state=all&type=issues` returned only the unrelated Renovate Dependency
Dashboard #41; existing labels are `bug`, `ci`, `dependencies`, `docs` and `enhancement`; **none** of
`ready`, `needs-decision`, `gated` or `residual` exists; every project column is empty. No migrated issue
number exists.

A marker `issue(ID)` below means the reconciled URL
`https://github.com/yotamelkaslasy/durable-agents/issues/<N>` recorded for that
ID in `import-receipts.jsonl`; never guess a number from creation order or PR numbering. `snapshot` means
the frozen roadmap at
`http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md`.
`issue index` means `https://github.com/yotamelkaslasy/durable-agents/issues`.

## Cutover change set

The GO-named cutover commit creates no file, deletes exactly one, and modifies exactly the paths below. A
newly discovered Markdown link or current-authority sentence stops the cutover for user approval; it is
never added on discovery. Import receipts, the cutover record and the runbook are committed before the
cutover commit and are not part of it.

| Path | Action | Exact rule |
| --- | --- | --- |
| `AGENTS.md` | modify | Replace the `Open work` table row and the roadmap backlog bullet with the text below; keep the rest of the file byte-identical. |
| `README.md` | modify | Replace the `docs/` subdirectory line with the text below; no other line. |
| `docs/AGENTS.md` | modify | Replace the `roadmap.md` tier row with the Gitea-issues row below; no other line. |
| `docs/README.md` | modify | Delete the `roadmap.md` index row; every surviving doc remains listed. |
| `docs/roadmap.md` | delete | Delete only after the recorded GO and the final checks; the pinned git snapshot remains historical evidence. |
| `.agents/skills/durable-agents-elephant/SKILL.md` | modify | Replace the `roadmap` trigger word and the roadmap link line with the text below. |
| `.agents/skills/session-audit/SKILL.md` | modify | Replace the description phrase and the `Where findings go` defect bullet with the text below. |
| `.agents/skills/egm-bootstrap/SKILL.md` | modify | Replace both roadmap references with `issue(EGM-3)`. |
| `.agents/skills/react-performance-audit/SKILL.md` | modify | Replace `roadmap row` with `Gitea issue` in the report step. |
| `.agents/skills/gitea-local/SKILL.md` | modify | Add the `Work tracking (migrated backlog)` section below; keep its CI and credential guidance unchanged. |
| `.agents/egm/ADAPTER.md` | modify | Replace the two roadmap-decision passages with the issue links below; keep the EGM dispatch contract. |
| `docs/reference/README.md` | modify | Replace the live roadmap link with `issue index`; no other line. |
| `docs/reference/dsh/README.md` | modify | Apply the four exact replacements below: current authority becomes issues; the 2026-11-05 survey statements become historical and pin `snapshot`. |
| `docs/reference/hermes/ui-interactions-and-surfaces.md` | modify link only | Line 203: the `R-QW5-A` roadmap link destination becomes `issue(R-QW5-A)`; keep the link text and the survey sentence. |
| `docs/designs/2026-11-15-egm-implementation.md` | modify link only | Line 14: `[Roadmap items EGM-2 and EGM-3](../roadmap.md#2-host-runtime-and-capability)` → `[EGM-2](issue(EGM-2)) and [EGM-3](issue(EGM-3))`; keep the sentence. |
| `docs/designs/2026-11-17-frame-path-and-ownership-baseline.md` | modify links only | Line 82: `[DEC-1 and the survey residuals](../roadmap.md)` → `[DEC-1 and the survey residuals](snapshot)`. Line 651: `[The roadmap](../roadmap.md)` → `[The frozen roadmap](snapshot)`. Keep the history. |
| `docs/designs/2026-11-17-repeat-call-reminder.md` | modify link only | Line 10: `This design implements roadmap [LOOP-1](../roadmap.md).` → `This design implements LOOP-1 (completed).` The frozen 98-row snapshot does not contain the retired row. |
| `docs/designs/2026-11-17-shared-team-board.md` | modify link only | Line 15: `[DSR-D5 in the roadmap](../roadmap.md)` → `[DSR-D5](issue(DSR-D5))`; keep the design scope sentence. |
| `docs/designs/2026-11-17-storage-recovery.md` | modify link only | Line 10: de-link completed `DSR-2-R1`; this design is its implementation record. |
| `docs/designs/2026-11-17-worktrees.md` | modify links only | Line 28: `They return to the roadmap as [D9](../roadmap.md)` → `They remain tracked as [D9](issue(D9))`. Line 204: `recorded as DSR-2-R1 in the [roadmap](../roadmap.md)` → `recorded by [the storage-recovery design](2026-11-17-storage-recovery.md)`. |
| `docs/designs/2026-11-19-startup-replay.md` | modify link only | Line 18: `STORE-1 in [the roadmap](../roadmap.md) is ready for P1` → `STORE-1 is ready for P1 per [its issue](issue(STORE-1))`. |

`docs/designs/2026-11-19-gitea-work-tracking.md` and `docs/designs/SITEMAP.md` are **not** in the cutover
change set. The design header changes only at approval or landing under the design rules; the sitemap is
regenerated only when a design header changes, and the cutover changes none.

## Exact prose replacements

### `AGENTS.md`

Replace the `Open work` row with:

```md
| Open work | [Gitea issues](https://github.com/yotamelkaslasy/durable-agents/issues) (open issues; closed `residual` is dormant, not fixed) |
```

Replace the five-line roadmap bullet (currently lines 44–48) with:

```md
- Repository [Gitea issues](https://github.com/yotamelkaslasy/durable-agents/issues) are the only backlog: open issues carry one status label (`ready`,
  `needs-decision`, `gated`); closed `residual` issues are dormant, not fixes. A non-trivial change
  starts as a design under [docs/designs/](docs/designs/README.md); the user's `/egm-review` gates
  `Status: approved`, and implementation starts after approval. A shipped decision becomes `implemented`;
  a reversal is a new design naming the old one, and the old one becomes `superseded`. Finished work closes its issue; ids are never reused.
```

The file is 99 lines before the edit and 99 after it: the replacement keeps the original five-line height,
which stays within the verifier's 100-entry count.

### `README.md`

Replace the `docs/` subdirectory line (line 24) with:

```md
- `docs/`: [docs/README.md](docs/README.md) — the documentation index: architecture, reference, design records and their review evidence; open work is in Gitea issues.
```

### `docs/AGENTS.md`

Replace the `roadmap.md` table row (line 11) with:

```md
| [Gitea issues](https://github.com/yotamelkaslasy/durable-agents/issues) | The only list of unfinished work (open issues; closed `residual` is dormant, not fixed) |
```

### `docs/README.md`

Delete line 12, the `roadmap.md` row. Do not add a replacement row: Gitea issues are not a docs file, and
the index lists surviving files under `docs/` only.

### `.agents/skills/durable-agents-elephant/SKILL.md`

In the description, replace `architecture, roadmap, design record` with `architecture, backlog, design
record`. Replace the roadmap link line (line 13) with:

```md
- Repository [Gitea issues](https://github.com/yotamelkaslasy/durable-agents/issues): the one list of unfinished work (open issues; closed `residual` = dormant limitation).
```

### `.agents/skills/session-audit/SKILL.md`

In the description, replace `routing findings to the roadmap or a design` with `routing findings to Gitea
issues or a design`. Replace the three-line defect bullet (lines 148–150) with:

```md
- A defect in shipped code: fix it, or open a [Gitea
  issue](https://github.com/yotamelkaslasy/durable-agents/issues) — the issues
  are the only backlog, with status labels `ready`, `needs-decision` and `gated`, closed `residual`
  limitations, and ids never reused.
```

### `.agents/skills/egm-bootstrap/SKILL.md`

Replace `and the roadmap owns the runtime-definition decision.` with `and [issue
EGM-3](issue(EGM-3)) owns the runtime-definition decision.` Replace `point at the roadmap's
runtime-definition decision.` with `point at [issue EGM-3](issue(EGM-3)).`

### `.agents/skills/react-performance-audit/SKILL.md`

Replace `Offer to land it as a design record or roadmap row instead of starting edits.` with `Offer to land
it as a design record or a Gitea issue instead of starting edits.`

### `.agents/skills/gitea-local/SKILL.md`

Add this section after `Workflow: issues` and before `Raw API escape hatch`:

```md
## Work tracking (migrated backlog)

Repository issues are the one backlog; `docs/roadmap.md` is retired. For open work, read the one status
label (`ready`, `needs-decision`, `gated`) and the issue's **Next allowed action**; `ready` is not
implementation approval, and a missing design or caller request is still a gate. Closed issues labeled
`residual` are dormant limitations, not fixes: search them by stable ID or one keyword/symptom phrase,
report candidates, and reopen only after the user records the decision and an operator changes the label.
Enumerate all states with `issue list --state all --type issues` or `api GET
'/repos/yotamelkaslasy/durable-agents/issues?state=all&type=issues' --paginate`; the one-page
list is not enumeration. The Issue scan is read-only: it must not comment, label, close, create, move
cards or edit schedules. After the cutover, a failed Gitea read means "cannot inspect work", not "no
work": pause selection/status changes and reconcile before acting.
```

### `.agents/egm/ADAPTER.md`

Replace `Runtime definition registration is a roadmap decision, not an Open Question of a landed record.`
with `Runtime definition registration is [issue EGM-3](issue(EGM-3)), not an Open Question of a landed
record.` Replace the deferred-decisions bullet (lines 173–175) with:

```md
- The remaining deferred product decisions this mapping depends on are issues [`EGM-2`](issue(EGM-2))
  (per-persona permission-preset routing and the cheaper reviewer model evaluation) and
  [`EGM-3`](issue(EGM-3)) (runtime definition registration). Per-definition model selection has shipped
  with an empty initial assignment mapping, and the per-definition child tool policy shipped in
  `docs/designs/2026-11-15-egm-child-tool-policy.md`. They are not Open Questions of this landed file.
```

### `docs/reference/README.md`

Replace the two-line roadmap sentence (lines 15–16) with:

```md
becomes work only through [repository
issues](https://github.com/yotamelkaslasy/durable-agents/issues) and a decision in
[docs/designs](../designs/SITEMAP.md).
```

### `docs/reference/dsh/README.md`

- Line 9: `[the roadmap](../../roadmap.md) (the DSR rows)` → `[repository
  issues](https://github.com/yotamelkaslasy/durable-agents/issues) (the DSR
  issues)`.
- Line 19: `the DSR roadmap rows name their page and section` → `the DSR roadmap rows named their page and
  section at that survey`.
- Line 53: `[the roadmap](../../roadmap.md) sections 4 and 5` → `[the 2026-11-05
  roadmap](http://gitea.example.com/yotamelkaslasy/durable-agents/src/commit/b3b1a088b5b4d8e74467b2b1100fb7df63267811/docs/roadmap.md)
  sections 4 and 5`.
- Lines 109–124: make the candidate index historical and exact:

```md
Each page ranks its own candidates with evidence, owner and effort. This table records the subset that was
on the 2026-11-05 roadmap and needed a decision or was unblocked then; open work now lives in repository
issues.

| 2026-11-05 roadmap row | What | Page |
| --- | --- | --- |
| DSR-4 | Truncated-recall spill | [persistence-and-storage.md](./persistence-and-storage.md) |
| DSR-8 | Subagent naming | [delegation-and-workflow.md](./delegation-and-workflow.md) |
| DSR-10 | Stale plan-review repair | [policy-and-interaction.md](./policy-and-interaction.md) |
| DSR-14 | Connect state machine | [web-platform-and-wire.md](./web-platform-and-wire.md) |
| DSR-D1…D7 | MCP dependency, scheduler, LOOP-3 contract, plan-policy section, team board, radius/hairline/menus, transcript window ownership | the page each row names |

Candidates deliberately left off the 2026-11-05 roadmap, with their trigger, are in each page's own list:
structured subagent output (a programmatic consumer), cross-branch messaging (a team board), inherited
documents as-of a fork cut (B13), and the cheap job-contract fields (a second notice producer).
```

## Link-only destinations

Use `snapshot` with the line/section anchor only where the original sentence named one. For a completed
ID, the frozen 98-row snapshot does not contain the retired row; use the implementing design or de-link as
the table above states.

| File:line | Current destination | New destination |
| --- | --- | --- |
| `docs/reference/hermes/ui-interactions-and-surfaces.md:203` | `../../roadmap.md#session-rail-qw5` | `issue(R-QW5-A)` |
| `docs/designs/2026-11-15-egm-implementation.md:14` | `../roadmap.md#2-host-runtime-and-capability` | `issue(EGM-2)` and `issue(EGM-3)` |
| `docs/designs/2026-11-17-frame-path-and-ownership-baseline.md:82` | `../roadmap.md` | `snapshot` |
| `docs/designs/2026-11-17-frame-path-and-ownership-baseline.md:651` | `../roadmap.md` | `snapshot` |
| `docs/designs/2026-11-17-repeat-call-reminder.md:10` | `../roadmap.md` | de-link; `LOOP-1` is completed and this design is its record |
| `docs/designs/2026-11-17-shared-team-board.md:15` | `../roadmap.md` | `issue(DSR-D5)` |
| `docs/designs/2026-11-17-storage-recovery.md:10` | `../roadmap.md` | de-link; `DSR-2-R1` is completed and this design is its record |
| `docs/designs/2026-11-17-worktrees.md:28` | `../roadmap.md` | `issue(D9)` |
| `docs/designs/2026-11-17-worktrees.md:204` | `../roadmap.md` | `2026-11-17-storage-recovery.md` |
| `docs/designs/2026-11-19-startup-replay.md:18` | `../roadmap.md` | `issue(STORE-1)`, with the sentence reordered as above |

## Deliberately outside the allowlist

- `scripts/verify-docs-index.test.ts:72–73` uses a **synthetic** `docs/roadmap.md` to prove missing index
  entries are rejected. Retain it; it is not a live roadmap consumer.
- `docs/designs/reviews/**` is immutable review evidence; the link checker excludes it as a source. Do not
  rewrite its historical roadmap text.
- Survey-page ID mentions in `docs/reference/dsh/*.md` and `docs/reference/hermes/*.md` are citations of
  the 2026-11-05 or 2026-11-09 survey state, not current authority. They may keep the word "roadmap"; the
  dsh README's live candidate index above is the one exception. Do not invent issue URLs for IDs that have
  no manifest row (for example DSR-4, DSR-8, DSR-10, DSR-14).
- Implementation-plan rows in proposed or archived designs that schedule a roadmap edit are owned by those
  designs; each design updates its own plan when it lands. They are not cutover edits.
- `.agents/worktrees/**` are separate checkouts; do not edit or enumerate their copies into this migration.
- No change to `packages/`, `apps/`, the Gitea API scripts, credential storage or the host scheduler is
  authorized by this map.

## Recheck before cutover

1. Search authored Markdown for actual link destinations `roadmap.md`, excluding `docs/designs/reviews/**`
   and `.agents/worktrees/**`. The result must equal the link-only table above. A new destination stops the
   cutover for approval.
2. Search the authority files above for live sentences that say the Markdown file owns work, that a reader
   should add a roadmap row, or that a roadmap row is the current decision owner. The result must be
   covered by this map; a new sentence stops.
3. Substitute `issue(ID)` only from `import-receipts.jsonl`; verify each URL with an authenticated GET and
   each title's leading ID. Do not guess numbers.
4. Re-run `vp run verify-md-links`, `vp run verify-docs-index` and `vp run verify-designs` after the edit.
   The 15 current failures under `.agents/worktrees/wt-cd9f3d43/` are a dated baseline; any different
   failure path fails the cutover.
