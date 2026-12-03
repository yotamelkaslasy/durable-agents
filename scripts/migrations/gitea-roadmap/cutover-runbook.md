# Cutover runbook — Gitea authority handoff

Status: proposed preflight input. **No step below has been executed.** The design is `Status: proposed`; the
schedule still holds its old prompt, the roadmap still owns work, and no migrated issue, label or project
card exists. This runbook is the exact procedure the operator follows only after the user approves [the
design](../../../docs/designs/2026-11-19-gitea-work-tracking.md), [the manifest](manifest.md), [the file
map](file-map.md) and [the prompt](issue-scan-prompt.txt). It is not an authorization to write.

Frozen roadmap: `docs/roadmap.md` blob `63535bb29e7830d33bb794500a06e65ff042c54b`. Observed 2026-11-19
evening, Asia/Jerusalem: blob matches, `HEAD` is `a09d495e6f44bfd76ec549814dba0a39db854f75`, the only issue
is Renovate Dependency Dashboard #41, no status label exists, and every project column is empty. Recheck
all of these at the gate; do not trust this paragraph as current state.

## Roles, freeze and record

- **User:** sole decision-maker and cutover approver. The user declares the freeze, records **GO** or
  **NO-GO**, and decides any ambiguous or divergent row.
- **Operator:** the one session that executes this runbook. It records evidence, stops on any failed check,
  and never substitutes its own judgment for a user decision.
- **Freeze:** before the first issue write, the user tells the operator to freeze the backlog. Record the
  instruction, time, reviewed roadmap blob, reviewed input blobs and operator session id in
  `cutover-record.md`. The freeze covers `docs/roadmap.md`, all issue/label/project writes and any competing
  backlog artifact. Pause the Issue scan when the freeze is recorded and keep it paused until the
  post-cutover activation. The freeze ends only with the recorded GO that lands the cutover, or an
  explicit user abort. It is a workflow rule, not a lock; the blob checks below detect drift.

## Artifacts

| Path | Role | Exists now? |
| --- | --- | --- |
| `manifest.md` | Frozen 98-row proposal; not a receipt | yes |
| `file-map.md` | Frozen cutover path and link allowlist | yes |
| `issue-scan-prompt.txt` | Proposed literal schedule prompt | yes |
| `cutover-runbook.md` | This procedure | yes |
| `import-receipts.jsonl` | Durable per-ID create/verify receipt | no; created during import |
| `cutover-record.md` | Freeze, checks, GO/NO-GO and cutover commit | no; created during migration |

The receipt and record are committed before the cutover commit; neither is part of the cutover change set.

## Import batches

1. Work in manifest order, at most **10 rows per batch**.
2. Before each batch, run the all-state enumeration and collision check below, and confirm the four status
   labels exist exactly as recorded.
3. Create one issue per row with the wrapper so label names resolve:
   `issue create --title "$TITLE" --body-file "$BODY_FILE" --labels "$LABEL"`.
4. For a residual, immediately close the created number with `issue close "$NUMBER"`. Creation and closure
   are separate; a create that succeeded and a close that failed is a partial row.
5. Fetch the issue back, compare the fields below, append one receipt line, and commit the receipt file
   with the migration branch before the next batch.

### Status labels

Check `$S/gitea issue labels` first. If a label is absent, create it with `$S/gitea api POST
/repos/yotamelkaslasy/durable-agents/labels '<json>'` and this exact object body, substituting the
row's name, color and description:

| Name | Color | Description |
| --- | --- | --- |
| `ready` | `0e8a16` | Scoped and unblocked; the Next allowed action may begin |
| `needs-decision` | `5319e7` | A product or scope choice is missing; the user decides |
| `gated` | `fbca04` | Opens only on the named trigger |
| `residual` | `6e7781` | Dormant limitation of shipped behavior; closed, not fixed |

```json
{"name":"<name>","color":"<color>","description":"<description>"}
```

If a label exists with another color or description, stop; do not overwrite it. Record every label id.

### Receipt field

One JSON object per line in `import-receipts.jsonl`:

```json
{"id":"TEST-3","number":0,"url":"https://github.com/yotamelkaslasy/durable-agents/issues","title":"<exact manifest title>","body_sha256":"<manifest body>","observed_body_sha256":"<API body>","state":"open","labels":["gated"],"create_response":{"number":0,"title":"<exact>","state":"open","html_url":"<url>"},"batch":1,"created_at":"<ISO>","verified_at":"<ISO>"}
```

The two SHA-256 fields are hashes of the manifest body and the API body after CRLF→LF and stripping exactly
one trailing newline. Compare the exact title, those hashes, the intended state, the label set exactly
`[status]`, and the absence of a project card. A matching ID with **any** divergent field is a stop, not an
adopt or an edit.

### Ambiguous create

On a timeout, 5xx or lost response, do **not** retry immediately.

1. Enumerate all states with the command below and match the exact leading stable ID.
2. **No match:** the create may not have landed. One retry is allowed after a second full enumeration; if
   the retry is also ambiguous, stop.
3. **Exactly one match:** fetch it and apply the receipt comparison. Exact equality adopts it and records
   the receipt. Any divergence stops for user reconciliation; never edit, close or delete it.
4. **More than one match:** stop.
5. A same-ID issue that existed before the batch is a collision: stop before writing and report it.

A failed close is reconciled the same way: enumerate, verify the intended issue, and retry the close once
only when it is the exact created record. Never delete an issue to retry.

### All-state enumeration and collision check

```bash
S=.agents/skills/gitea-local/scripts
$S/gitea api GET '/repos/yotamelkaslasy/durable-agents/issues?state=all&type=issues' --paginate \
  --jq '[.[] | select(.pull_request == null) | {number,title,state,labels:[.labels[].name]}]'
```

Exclude PRs. Extract the leading ID from each title and compare with the manifest set. Stop on any ID not
in the manifest, any duplicate ID, any unexpected state/label, or any count other than the receipt count.

### Project check

```bash
$S/gitea api GET '/repos/yotamelkaslasy/durable-agents/projects/2/columns' --jq '[.[] | {id,title}]'
$S/gitea api GET '/repos/yotamelkaslasy/durable-agents/projects/2/columns/<id>/issues' \
  --paginate --jq '[.[].number]'   # for each column id returned above
```

Expected: Backlog, To Do, In Progress, Done and **zero cards**. The import creates no cards. A card is a
stop; do not remove it without the user's decision.

## Pre-handoff gate

The roadmap owns work throughout this gate. Complete the checks in order and record each result in
`cutover-record.md`.

| Gate | Check | Pass condition |
| --- | --- | --- |
| G0 | Design and inputs approved | Design `Status: approved`; the design, manifest, map, prompt and runbook blobs named in the record; user approval recorded. |
| G1 | Freeze | User instruction, time, roadmap blob and operator session recorded; no competing write observed. |
| G2 | Manifest and import | 98 IDs; 33 open (15 `ready`, 10 `needs-decision`, 8 `gated`) and 65 closed `residual`; 98 receipts; exact field equality; no collision or extra migrated issue; zero cards. |
| G3 | Cutover branch | `git show --name-status --format= <cutover-sha>` is exactly the file-map allowlist (modify list plus `D docs/roadmap.md`; no add); every `issue(ID)` comes from a receipt; new URLs and pinned sources fetch; local gates pass. |
| G4 | Scan precheck | Task paused; `schedule_view` shows the unchanged task id, target and weekday 10:00 Asia/Jerusalem timing, and the checked-in prompt bytes; the safe dry run produced an acceptable report with untested branches named. |
| G5 | Final re-read | `git hash-object docs/roadmap.md` still equals the frozen blob; the issue inventory and cards are unchanged since G2; no unapproved path differs. |
| G6 | Go/no-go | The user records **GO** with the G0–G5 evidence and the cutover commit to create. Anything else is **NO-GO**. |

### G2 commands

```bash
git hash-object docs/roadmap.md
$S/gitea api GET '/repos/yotamelkaslasy/durable-agents/issues?state=all&type=issues' --paginate \
  --jq '[.[] | select(.pull_request == null) | {number,title,state,labels:[.labels[].name]}]'
$S/gitea api GET '/repos/yotamelkaslasy/durable-agents/projects/2/columns' --jq '[.[] | {id,title}]'
```

### G3 commands

```bash
git show --name-status --format= <cutover-sha>
vp run verify-md-links        # only the recorded 15 worktree paths may remain
vp run verify-docs-index      # must pass
vp run verify-designs         # must pass
```

Capture the `verify-md-links` output and compare its path set with the recorded baseline, not its count.
A new path, or a baseline path that disappeared, fails the cutover. The baseline is the 15
`.agents/worktrees/wt-cd9f3d43/` paths recorded in the cycle 02 resolution; they are unrelated to this
change and are not a waiver.

### G4 safe dry run

1. Confirm the task is paused; it was paused at the freeze. If it is active, stop the gate and record the
   inconsistency rather than editing it here. Never send the prompt into the existing target session
   `session-c0368cc3-b3a9-4225-bd3a-95e577c80f4d`.
2. Install the exact checked-in prompt while paused, then `schedule_view` and compare the stored prompt
   SHA-256 with the file.
3. Have the user open a disposable supervised session (or direct a supervised child) with that exact prompt
   and the `gitea-local` skill; observe the report; close or leave it unused afterward.
4. Accept only a report that states the window, covers currently open issues it inspected, lists
   cap-omitted and `unclassified` numbers, separates the decision queue, shows selected versus unselected
   ready work or discloses an unavailable board, reports errors as errors, and makes no mutation.
5. Record branches that were **not** observed as prompt-reviewed but untested: the 250-open cap, the
   20-body and 50-comment caps, the closed-residual exact and keyword lookups, board failure,
   authentication/pagination failure, and an issue opened and closed inside the window. A live run cannot
   prove those branches.

## Cutover

After G6 records **GO**:

1. Create the cutover commit on the migration branch. Its diff is exactly the file-map allowlist. Its
   message names the record blob, the roadmap blob and the statement "Gitea issues are authoritative from
   this commit."
2. Merge or push it to `main` through the reviewed path. The commit that deletes `docs/roadmap.md` is the
   observable authority marker.
3. After the cutover, append the commit SHA and merge time to `cutover-record.md` in a record-only
   follow-up, or record them in the session log when the branch is already merged. Do not rewrite the
   GO/NO-GO line and do not restore the roadmap.

There is no implicit rollback and no second live backlog after this point.

## Post-handoff

1. Resume the paused Issue scan only after the cutover, then `schedule_view` and verify its id, target,
   timing and prompt. If activation or the first report fails, pause it and repair the report; keep Gitea
   authoritative.
2. A failed Gitea read means **cannot inspect work**, not "no work". Pause new selection and status
   transitions, report observations provisionally, and reconcile when service returns.
3. Do not restore `docs/roadmap.md`, recreate a live roadmap or treat a stale local copy as the backlog.
4. Mark the design implemented only when the handoff and read-only scan work; the later write capability
   remains a separate design.

## Failure matrix

| Failure | Phase | Action |
| --- | --- | --- |
| Roadmap blob differs, `HEAD` has an unapproved path, or an unexpected issue/label/card appears | pre-handoff | Stop; **NO-GO**; keep the roadmap authoritative and the scan paused; the user decides whether to re-freeze and regenerate the manifest. |
| A matching ID has divergent title/body/state/labels, or an ambiguous create is not exact | pre-handoff | Stop that row; **NO-GO**; never edit, close or delete it; user reconciles. |
| A link, gate or external URL check fails | pre-handoff | **NO-GO**; fix or stop; do not delete the roadmap. |
| Prompt bytes differ, the dry run is unacceptable, or the target/cadence changed | pre-handoff | **NO-GO**; keep the scan paused; repair before retry. |
| Gitea is unreachable during import or the gate | pre-handoff | Stop; roadmap stays authoritative; no deletion; report the failure, not an empty list. |
| The cutover commit/merge fails | pre-handoff | No handoff; roadmap stays authoritative; repair and re-run the gate. |
| Gitea, the scan or a post-handoff audit fails after the cutover | post-handoff | Gitea remains authoritative; no roadmap restore; pause selection/status transitions and the scan, report provisionally, reconcile or fix forward. |

## Go/no-go record

Create this once the gate is complete; commit it before the cutover commit.

```md
# Cutover record — Gitea work tracking

Status: DRAFT | NO-GO | GO | CUT OVER

- User instruction and time:
- Operator session:
- Reviewed design / manifest / map / prompt / runbook blobs:
- Frozen roadmap blob:
- Freeze scope acknowledged:
- G2 issues/receipts/cards:
- G3 allowlist diff and gate outputs:
- G4 schedule id / target / timing / prompt SHA-256 / dry-run report:
- G5 final re-read:
- Decision: GO | NO-GO
- Cutover commit:
- Post-handoff scan state:
```

The record is evidence, not approval by itself. A missing user GO means no cutover, regardless of how many
checks passed.
