---
name: session-audit
description: 'Use when analyzing a durable-agents session from its committed log — transcript, tool calls, timings, tokens, cost, goal rounds, or a dashboard URL — to separate what the harness did, what the task asked, and what the tree gained. Covers locating and decompressing session.v1.jsonl.zstd, replaying writes by id, computing numbers in code, and routing findings to GitHub issues or a design. Triggers: session audit, session log, replay the transcript, analyze this session.'
---

# Session log audit

The Node host commits one append-only log per session. Everything a model saw is in it; the dashboard is a
projection of it and is frequently the wrong source. Audit from the log.

Three questions, answered separately: **the harness** (wall clock, model time vs tool time, tokens, cost,
context growth, tool mix), **the task** (the first `pi.user` entry is the ask — often a path to a
`.scratch/sessions/<batch>/*.md` plan), and **the result** (what the tree carries now, which gates ran,
what stayed uncommitted). Merging them into one narrative produces a report that sounds thorough and
answers nothing.

## Locate and replay

```
<DURABLE_AGENTS_DATA_DIR or ~/.durable-agents>/sessions/<project-key>/<session-id>/session.v1.jsonl.zstd
```

`<project-key>` is the session cwd wrapped in `--` with every separator replaced by `-`:
`/home/me/Projects/repo` becomes `--home-me-Projects-repo--`. Do not derive it by hand — the session id is
unique:

```bash
find ~/.durable-agents/sessions -maxdepth 2 -name '*<session-id>*'
```

`stat -c '%y %s'` tells "still working" from "finished"; a fresh mtime with no new entries is usually a
`seenAt` document delta, not work.

Decompress into `.scratch/` (gitignored) and never edit the log:

```bash
mkdir -p .scratch/audit && zstd -dc <log> > .scratch/audit/session.jsonl
```

One `header` line, then one `commit` line per commit: `{format, type:"commit", seq, writes[]}`. The write
types that matter: `entry` (the model-visible transcript), `task` (`pi.generation` or `pi.tool`),
`submission` (a write request and its settlement), and `document.create`/`document.change`/`document.retire`.
The same id appears in many commits: **key by id, last write wins**. Order the transcript by entry **id**,
never by the `seq` of the commit that wrote it — a resumed session re-commits existing entries and write
order scrambles.

## Format facts that bite

- `pi.assistant` and `pi.tool-result`: facts live in `model[0]` — `content[]` parts (`thinking`, `text`,
  `toolCall`), `usage`, `stopReason`, `durationMs`, and for results `details`.
- `da.context` and `pi.system`: `model[0].content` is a **string**, not a part list; `pi.system` also
  carries `sections`. A loop that reads `part["text"]` returns empty strings and looks like "no context".
- `da.job-registered` / `da.job-settled`: facts live in `data` (`jobId`, `label`, `startedAt`,
  `finishedAt`, `status`).
- `da.goal-round` / `da.goal-verdict`: facts live in `data` (`round`, `verdict`, `reason`, `failure`).
- `task`: `startedAt` / `endedAt` are top-level, with `state.status` and `input.callId` (join a tool result
  to its tool name through the call id).
- A tool result's `durationMs` is **total wait, not execution**: compare it with `details.timeoutMs`. A
  wait longer than the timeout that did not set `timedOut` was parked before it ran.
- `document.change` writes carry `content.ops` deltas, not `value`; `value: null` is normal there.
- Ids are integers — sort numerically, not as strings.

## Compute every number in code

```python
import json, collections, datetime, statistics
recs = [json.loads(l) for l in open(".scratch/audit/session.jsonl") if l.strip()]
entries, tasks = {}, {}
for r in recs[1:]:
    for w in r.get("writes") or []:
        v = w.get("value")
        if not isinstance(v, dict) or "id" not in v:
            continue
        if w["type"] == "entry":
            entries[v["id"]] = v
        elif w["type"] == "task":
            tasks[v["id"]] = v
def m0(e):
    return (e.get("model") or [{}])[0]
def txt(e):
    c = m0(e).get("content")
    if isinstance(c, str):
        return c
    return "".join(p.get("text") or p.get("thinking") or "" for p in (c or []) if isinstance(p, dict))
gen = [(k, e) for k, e in sorted(entries.items()) if e.get("kind") == "pi.assistant"]
print("layers:", collections.Counter(e.get("kind") for e in entries.values()))
print("generations:", len(gen), "errors:", sum(1 for _, e in gen if m0(e).get("stopReason") == "error"))
print("model_s:", sum((m0(e).get("durationMs") or 0) for _, e in gen) / 1000)
step = max(1, len(gen) // 8)
for i, (_, e) in enumerate(gen):
    u = m0(e).get("usage") or {}
    if i % step == 0:
        print(i, datetime.datetime.fromtimestamp((m0(e).get("timestamp") or 0) / 1000).strftime("%H:%M"),
              "prompt", (u.get("input") or 0) + (u.get("cacheRead") or 0),
              "cost", round((u.get("cost") or {}).get("total") or 0, 4))
mix, calls = collections.Counter(), {}
for _, e in gen:
    for p in m0(e).get("content") or []:
        if isinstance(p, dict) and p.get("type") == "toolCall":
            mix[p.get("name")] += 1
            calls[p.get("id")] = p.get("name")
out = collections.Counter()
for _, e in sorted(entries.items()):
    if e.get("kind") == "pi.tool-result":
        out[calls.get(m0(e).get("toolCallId"), "?")] += len(txt(e))
print("tools:", mix.most_common())
print("result_chars_by_tool:", out.most_common())
```

Then compute the rest from the same records: latency percentiles (`statistics.quantiles`), the cost
breakdown (`usage.cost` per field), job wall from the `da.job-*` pairs, and per-generation prompt growth.
A hand-built table's maximum is the number you get wrong first.

## Read the wall clock honestly

Sum generation `durationMs` and job spans separately. Model time above roughly 70 % of the span means the
session was inference-bound: the lever is context, not tools. A single tool `durationMs` far above its
`details.timeoutMs` is a park (an approval or a lane), not slow work — say so instead of calling the tool
slow. Inter-generation gaps below a second are harness overhead; gaps of minutes with no entries are a
park or a dead provider.

## Context growth and cost

`prompt = usage.input + usage.cacheRead`. Report the trajectory (first, quarter points, max), not one
average. Count `pi.compaction` entries: none, with a prompt near the route's window, is the next event.
Rank tool output by tool (`codemode` scripts dominate when present) and count `da.context` characters —
subagent messages and workspace instructions are injected as user messages and re-read on every
generation.

## Did the session finish?

- The newest `pi.assistant` is `stopReason: "stop"` with text; every working step is `toolUse`.
- `stopReason: "error"` with empty content and zero usage is a provider failure, not a verdict.
- No `task` has `state.status: "running"`; every `da.job-registered` has its `da.job-settled`.
- `da.goal-round` counts against the verdicts beside them: a burst of rounds with identical reasons is a
  loop, not progress.

## The result, verified

Read the ask from the first `pi.user` entry. If it is a plan path, read the plan and check its promises
against the tree. Then `git log --oneline <base>..HEAD`, `git status --short`, `git worktree list`, and
whether the session's commit is contained in `main`. A claimed `pnpm verify` is a claim: re-run it once the
log shows the session finished, capture to `.scratch/verify-<name>.log` with `EXIT=$?` appended, and
report the exit. Never run the full gate while the log shows another session still editing.

## Where findings go

- A defect in shipped code: fix it, or open a [Gitea
  issue](https://github.com/yotamelkaslasy/durable-agents/issues) — the issues are the only backlog, with status labels `ready`, `needs-decision` and
  `gated`, closed `residual` limitations, and ids never reused.
- A decision that reverses a recorded one: a **new** design that cross-references the old one; never
  edit a design into its opposite. Read [the design rules](../../../docs/designs/README.md) first.
- A limitation of shipped behavior: a residual row with its trigger, never planned work.
- Harness observations belong with the standing rules in [AGENTS.md](../../../AGENTS.md), not in a
  session's design record.

## Rules

- Every number computed in code on the parsed records.
- Cite `path:line` you opened in this session for every finding; state unverified suspicions as
  suspicions.
- Name the snapshot time, whether the session was still running, and what remained.
- A dashboard URL is the projection: resolve the log before believing the page.
- Keep scratch output under `.scratch/`; never commit it.
