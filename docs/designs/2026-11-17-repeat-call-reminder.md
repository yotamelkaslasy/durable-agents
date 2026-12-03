# The repeat-call reminder at 3, 5 and 8 calls

Status: implemented
Date: 2026-11-17
Author: Yotam Elkaslasy
Reviewed: docs/designs/reviews/2026-11-17-repeat-call-reminder/05

## Overview

This design implements LOOP-1 (completed). A model that calls the same tool with
identical arguments three, five and eight times in a row receives a short advisory reminder, admitted
as one committed sourced-context entry that the next host reconstructs from the log alone. It ports
DSH's `repeat-tool-reminder` guard onto the channel this host already owns: it adds no bypass, changes
no tool result, and adds no settings.

D1, D2 and D3 were answered by the user on 2026-11-17; the Open Questions table records each
consequence. The user also confirmed that the copy stays verbatim and that the chain keeps the
single-slot shape (Non-Goals).

The reminder copy is this host's. It starts from DSH's guard at `packages/guard/repeat-tool-reminder`,
whose thresholds and copy the 2026-10-26 sweep record cites at `07-interaction-guard.md` row 1; the DSH
checkout is not in this tree and the record is historical, so this record owns the text and its marker
from here. The sweep record's other claim about this host — that Chat hides `da.context` rows — is
stale: the current layout draws them (The Problem).

### Terms

- **Sourced context** — the one durable entry kind every model-visible runtime message is stored as,
  `SOURCED_CONTEXT_KIND = "da.context"` (`packages/host-session/src/admission.ts:10`).
- **Writer** — `SourcedContextWriter` in the same file: the one submit path and the one-pending-write
  coalescing.
- **Admission** — `HostConversationContext.admitNotice`
  (`packages/host-session/src/conversation-context.ts:326`) for notice-shaped producers, and the
  writer's `admit` (`packages/host-session/src/admission.ts:163`) for a draft that needs no coalescing
  key. `HostConversationContext.onFileTouched` (`:187`) is the precedent for a tool-side observation
  that the composition root turns into a durable write.
- **Tool wrap** — `wrapTool` over a `ToolRegistration`, the mechanism every policy in
  `packages/host-tools/src/index.ts` is installed with.
- **Chain** — the one process-local record per session: the identity digest of the last observed call
  and its run length. **Count** is that length; there is no second name for it.
- **Canonical arguments** — the string the chain hashes: `JSON.stringify` over the arguments with
  object keys deep-sorted and array order kept. `packages/host-tools/src/loop-hygiene.ts` implements it.
- **Loop-hygiene extension** — the installed wrap. **Loop-check entry** — the durable `da.context` entry
  it admits. **Loop check row** — the client row D1 draws. **Reminder** is the copy the entry carries.
- **Code Mode nested call** — a tool call a `codemode` script makes through the composed surface. It
  carries a `/` in `api.callId` (`packages/host-tools/src/code-mode-results.ts:29`); the agent's own
  `codemode` call does not.
- **Admit, settle, unanswered, surface** — `admit` submits one durable write; it *settles* `done` when
  the entry is placed and `unanswered` when the surface moved under a queued write; the *surface* is
  the visible entry list a write is composed against (`admission.ts:26-40,208-220`).

## The Problem

**Nothing counts a repeated call.** A model can call `grep_files` with the same pattern, or `bash` with
the same command, indefinitely. `grep -rn "loop-hygiene" packages/` returns nothing; the only mentions
of the guard are the roadmap row and the 2026-10-26 sweep record. A stuck loop spends the reader's time
and tokens until the model changes approach or the reader interrupts.

**This does not replace the missing turn bound.** Pi's agent-loop `maxTurns` backstop is the user's
decision, roadmap HERM-2, and a bound there ends every loop, not only the identical-call shape. This is
the same turn's nudge.

**Two placements of the detector are wrong.** A detector installed with the file-observation policy is
inside the permission gate, so it never sees the gate's error result — and a model repeating a refused
call is a loop this design counts. A detector that counts every execute also sees Code Mode's nested
calls, so one legitimate script that calls a tool with identical arguments in a loop would fire.

**The row is drawn today.** `packages/client-transcript/src/layout.ts:308-319` turns every `da.context`
entry into a `context` row and `chat-context-row.tsx` labels it from its source; D1 records the current
behaviour. The sweep record's contrary claim and its provenance are in the Overview; the historical
record is not edited by this design.

**A chain with no reset treats a new instruction as a loop.** Reader input arrives through
`submitText` and the queue's `steer` and `edit` arms; D2 clears the chain at each.

## Goals

1. A detector that counts consecutive calls of one tool with identical arguments and fires at the
   third, fifth and eighth, using the copy recorded below.
2. Advisory semantics: the reminder never vetoes, rewrites, reorders or blocks a call, and never
   changes a tool result.
3. One write per firing: each firing adds at most one awaited durable write on the tool's own path, and
   the await ends when the write is submitted, not when a queued write is placed.
4. The nudge reaches the model as one committed `da.context` entry admitted through the existing
   writer, so a later host reconstructs it from the log alone.
5. The reader sees one quiet context row labelled `Loop check`, drawn by the existing context row.
6. Refused and errored calls count.
7. Nested Code Mode calls never count; the agent's own top-level `codemode` call does.
8. One chain per session, process-local, one small record per session, cleared on reader input.
9. No new dependency, no settings section, no Pi seam and no change to any tool schema.

## Non-Goals

- **Configurable thresholds, `include`/`exclude` patterns, an exclusion list or a settings section.**
  The roadmap fixes "3, 5 and 8", and the sweep's own stay-out line says not to add a settings page for
  guard thresholds before a guard exists. `LoopHygieneOptions` exists only as a constructor seam for
  tests; production constructs the class with its constants, and there is no factory option and no
  validator.
- **A blocking or escalating guard.** Blocking belongs to the permission gate and is a separate product
  decision.
- **Fuzzy or near-identical matching.** Identity is the tool name plus the canonical JSON of the
  arguments, so a tweaked path is a different call.
- **Detecting a loop with intervening calls.** The chain counts only consecutive identical calls:
  `grep`, read a hit, `grep` never forms a run, and that mixed-progress loop is the known miss. The
  user kept this shape; revisiting it is a successor roadmap row or the HERM-2 bound, not a detector
  change here.
- **Chain sharing between a parent and its subagent.** Independent sessions keep independent chains.
- **Reminders past the eighth call (D3)**, or a reset on compaction.
- **A durable or restart-surviving chain.** The chain dies with the process, so a resumed session
  starts clean and may draw the gentle reminder again on the third identical call of a new run. That is
  named as a limit, not answered with a seeding read.
- **A retry for a lost reminder.** A failed hook or admission loses one threshold and the next still
  fires; the loss is a residual with a trigger, not a pending queue.
- **A visible banner, a new transcript row kind, or a Turn opener.** The entry is a sourced context row;
  D1 keeps its source label.
- **Correcting the sweep record.** It is historical, left to git.
- **Projecting the entry's form into the client view.** D1 draws the row from a form-less sourced
  context, which is what this host's presenter already produces.
- **Softening the copy for the poll case.** The user confirmed the copy verbatim; the poll cost is
  accepted and recorded in Risks.

## Open Questions

None open. The decisions below were answered by the user.

| id | Question | Answer | Consequence |
| --- | --- | --- | --- |
| D1 | What the reader sees for the nudge | A quiet context row labelled `Loop check`. | The presenter has no `loop-hygiene` arm in `sourcedContextProvenanceOf` (`packages/host-session-view/src/present.ts:2773-2825`) and drops the entry's `form`, so the client receives a form-less sourced context; `sourcedRowForm` (`layout.ts:128-131`) returns null and `isSourcedContext` (`layout.ts:308-319`) draws the `context` row. One `CONTEXT_LABELS` entry keyed by source, one layout case covering a form-less and a `loop-check`-form entry, one card case. The admission form is `loop-check`, never `"notice"`, for any host that projects it. |
| D2 | When the chain resets | When the reader's input is admitted. | Three sites: `submitText`, and the queue's `steer` and `edit` arms. Each clears after `ensureSessionContext` returns and before the submission is admitted, so a refused or queued submission still clears; a queue command for an item the conversation does not carry does not. The queue arms reset before their own first step, so a refused steer, a refused replacement, or a `withdraw` that throws has already cleared the chain; an `ensureSessionContext` throw on submit leaves it intact. Both are one-sided: a cleared chain can only delay a reminder, and a retained chain only describes input the model last saw. `continue`, scheduled deliveries, job notices and subagent follow-ups submit no reader input through that seam and do not reset. The reset follows reader admissions in this process; a resumed process starts a clean chain. |
| D3 | What happens past the eighth reminder | The chain stays silent. | Detection keeps counting; only the copy stops. Nothing bounds the loop today other than a reader interrupt; HERM-2 (roadmap row `HERM-2`) is the undecided bound and would be the backstop. No escalation path is built. |

## Critical User Journeys (CUJs)

**CUJ 1 — the stuck search.** The model greps the same pattern, gets nothing, and greps it again. On the
third identical call the tool result commits, then a sourced entry the model reads at the next step says
it is repeating the same call. On the fifth and eighth it gets the detailed form naming the tool, the
count and the capped arguments. The third call was never blocked.

**CUJ 2 — the refused loop.** A model calls `write` on an existing file it has not read, three times
with the same body. Each call returns the read-before-mutate refusal (`FS_NOT_OBSERVED`, returned by
`withFileObservation` at `file-observation.ts:333-337` as an error result) unchanged. On the third the
model also receives the gentle reminder, because the detector sits outside that gate. On the fifth the
detailed form states that the repeated calls are not making progress.

**CUJ 3 — a reader interjection.** The model loops twice, the reader types a new instruction and the
model repeats its earlier call. Whether the instruction arrived as a submission or as a queue steer, the
chain was cleared at admission, so the repeat is the first of a new chain: no reminder.

**CUJ 4 — a legitimate program.** A Code Mode script calls `grep_files` four times with the same
argument in a loop. One `codemode` call commits and no reminder fires: nested calls are not part of the
chain.

**CUJ 5 — two sessions, one host.** A parent session and its subagent each repeat their own call. Each
session counts and receives its own entry.

**CUJ 6 — a legitimate poll.** A model starts a background job, then polls it with the same `bash`
command, byte for byte, three times because the job is still running. The third call draws the gentle
reminder. It is not blocked, the result is unchanged, and the reader sees one quiet `Loop check` row.
This is an accepted false positive: the thresholds are the policy, and the cost is one sentence plus one
row.

**CUJ 7 — an alternating read.** A model alternates `read` and `grep` over several files and never
repeats the same call twice in a row. No reminder fires.

**CUJ 8 — an identical fan-out.** A model emits three identical read-only calls in one step. The chain
observes them in completion order, so the third reaches the gentle threshold and the model gets the
reminder on its next step. The calls are identical, so this is intended: the reminder is advisory and
the results are unchanged.

## Technical Plan (Architecture)

```text
outermost                                  innermost
tool-result-boundary > loop-hygiene > command-floor > execution-mode > permission-gate
  > sandbox-policy > file-observation > tool
```

```text
tool call
  -> loop-hygiene wrap (host-tools, immediately inside the result boundary, outside every
     other policy wrap)
       -> LoopHygiene.observe(sessionId, tool, args)      [chain, thresholds, copy]
            -> onRepeatCall(repeat)                        [hook, awaited, failures reported]
                 -> HostConversationContext.admitLoopReminder(sessionId, repeat)
                      -> admitNotice(...)                  [one write, no coalesce key]
                           -> da.context entry at the next step boundary
reader input admitted
  -> submitText | queue steer | queue edit -> HostConversationContext.resetLoopHygiene(sessionId)
```

**Placement.** The extension sits **immediately inside `tool-result-boundary`, after the command floor
and the execution-mode wrap**. The extension array is applied inner to outer (`index.ts:733`), so that
slot is outermost among the policy wraps and innermost under the boundary: it observes a
gate-refused, floor-refused or sandbox-refused result, and the boundary still bounds everything,
including what this wrap returns. `coveredTools` (`index.ts:977-981`) is a `Map` keyed by tool name, so
a name installed by both a coding tool and an extension is wrapped once; the wrap list is
`[...coveredTools.values()]`, built after `coveredTools` exists. The one splice is
`extensions.splice(extensions.length - 1, 0, executionMode, commandFloor, loopHygiene)`, in that order.
A call whose `api.callId` contains `/` is a Code Mode nested call and updates nothing, through the one
exported `isNestedToolCall(callId)` predicate that `code-mode-results.ts` now owns; the agent's own
`codemode` call has no `/` and therefore counts. The wrap reads only `api.conversationId` and
`api.callId`, so it has no `api.env` short-circuit.

**Identity.** The chain key is the tool name plus the canonical JSON of the arguments Pi validated and
coerced before `execute`, hashed with SHA-1 and stored as hex. Pi's validator does not materialise schema
defaults (`pi-schema` `parse`), so an omitted optional property and the same value passed explicitly are
different digests; the wrap counts the model's own calls as the tool sees them.
`canonicalToolArguments(args: unknown): string`:

- object keys are deep-sorted with the default `sort()` order; arrays keep their order and their
  elements are recursed (a `grep_files` glob list is order-sensitive);
- `undefined` object properties are dropped and `undefined` array elements become `null`, exactly what
  `JSON.stringify` does; a top-level array or primitive is stringified as-is; a top-level `undefined`
  becomes `"undefined"` defensively, though a schema-validated call cannot produce one;
- the return type is `string`; the function assumes a JSON value decoded from the model's call, so it
  cannot receive a BigInt, symbol, `NaN`, `Infinity` or circular input and special-cases none;
- `host-tools` is a host-side package, so the `node:crypto` named import (`admission.ts:1`) is legal;
  the rule is the package's, not the other file's.

The record stores `createHash("sha1").update(`${tool}\u0000${canonical}`).digest("hex")`. A `write`
body is unbounded by the schema and the per-session record must stay small; the digest is exact at
constant size and is compared only against the single last-call record. One record per session is
`{ digest: string; count: number }`.

**Preview.** The detailed copy's `arguments` line is the raw `JSON.stringify(args)` (the validated
arguments the tool received, keys in the call's order), capped at 500 Unicode code points (`Array.from`,
one cap unit) with
`… (+N more code points)` appended. `Array.from` never splits a surrogate pair, so the cut is safe.
The raw string is one line, so the preview is one line. It is built only for the fifth and eighth
reminders; the third uses the fixed gentle copy. Every fired threshold builds its `text` before
`observe` returns, so a failing hook cannot lose the count. `consecutive_calls` and the run length are
the same number, `repeat.count`; `RepeatCall` carries no separate threshold.

**Admission shape.** `HostConversationContext.admitLoopReminder` takes the session id and a structural
record, so this package imports no `host-tools` type:

```text
admitLoopReminder(
  sessionId: string,
  repeat: { readonly sessionId: string; readonly tool: string; readonly count: number; readonly text: string },
): Promise<void>
```

It resolves the conversation from the session id and **delegates to `admitNotice`** with a draft of
`{ source: LOOP_HYGIENE_CONTEXT_SOURCE, producer: "host", text: repeat.text, form:
LOOP_HYGIENE_CONTEXT_FORM, data: { tool: repeat.tool, count: repeat.count } }` and **no coalesce key**
(`admitNotice`'s third parameter becomes optional). `admitNotice` reads `writer.visible`, builds
`contextSurfaceOf(entries)`, and calls `writer.admit`; with no key the writer never withdraws a pending
draft, so the call cannot return `undefined` on this path. The form stays in `data` because
`contextAdmissionRequestId` (`admission.ts:48-52`) includes it and it is durable provenance; this
host's presenter drops it (D1).

The request id is `da.context:loop-hygiene:loop-check:<digest>:<head>-<tail>`, where `<digest>` is
`sha1(repeat.text).slice(0, 16)`, and `<head>`/`<tail>` are the surface's first and last entry ids with
`?? 0` when the surface is empty. The id is deterministic, so Pi's request-id dedupe answers a repeated
admission against the same surface with the existing submission instead of a second entry.

The failure rule is one sentence: **silent for an unknown session, an `unanswered` settlement and a
`visible` rejection; reported only for a submit failure, by the writer.** `#conversation` may return
`undefined` (the runtime has not resolved yet, or the store no longer knows the session), so the write
is dropped silently. `admitLoopReminder` catches everything else and swallows it: the writer already
reports a submit failure (`admission.ts:192-195` reports and rethrows), and a `visible` rejection or an
`unanswered` settlement loses the reminder silently. The tool result is unaffected.

Because a reminder fires only from a tool call **while a run is live**, the write queues and is placed
at a step boundary; it is not appended as a standalone idle entry, so it never leaves the Turn it
corrects. The entry is a `role: "user"` message like every sourced context (`admission.ts:186`), so it
carries the same user-role authority; the reminder is distinguishable because it names the call and
the count.

The copy, verbatim including its newlines, and confirmed by the user:

```text
You are repeating the exact same tool call with identical arguments. Carefully analyze
the previous result before calling again: if the task is not complete, try a different
approach or different arguments instead of repeating the call.
```

```text
Repeated tool call detected:
- tool: <toolName>
- consecutive_calls: <count>
- arguments: <arguments, head-capped with "… (+N more code points)">
The repeated calls are not making progress. Do not call this tool with these exact
arguments again. Inspect the latest result and choose a different action, different
arguments, or finish the task if enough evidence has been gathered.
```

The detailed copy's "Do not call…" line is advice, not enforcement: the host does not block the call.
The detailed form names the tool and the count; the gentle form names neither, so a reader who sees
only the first row learns that something repeated, not what.

**Reset.** `HostConversationContext.resetLoopHygiene(sessionId): void` calls the structural port
`loopHygiene?: { reset(sessionId: string): void }`, reports a throwing port through `this.report`
(`conversation-context.ts:123-125`) and returns nothing; it is total, synchronous and never throws, and
a host with no port (a headless submit path) is a no-op. Three call sites:

- `submitText`: after the `if (conversationContext !== undefined) { await
  conversationContext.ensureSessionContext(conversation); }` block returns
  (`packages/host-session/src/submit.ts:52-54`), and before `conversation.submit`;
- the `steer` arm of `updateQueueCommand`: the first statement inside the arm, before the `runIsLive`
  check (`packages/host-session/src/queue.ts:68-74`), so a `SteerUnavailableError` still clears;
- the `edit` arm: the first statement inside the arm, before `withdraw` (`queue.ts:92-95`).

A queue command whose item the conversation no longer carries throws in `queuedInput` or
`runtime.submission` before either arm, so it does not clear; that is not reader input admitted to the
conversation. `sessions.submit` reaches `submitText` through the host-session provider
(`packages/host-session/src/provider.ts:396`); the subagent prompt (`subagents.ts:462`) uses that seam
and resets the child's own chain. `continue` submits no input (`continue.ts:27`), and scheduled
deliveries and job notices submit directly (`open/schedule.ts:204-235`, `subagents.ts:243-261`), so they
do not reset.

**Ownership.** The detector, the copy, the chain, the canonicalisation and the wrap are
`@durable-agents/host-tools`, beside `file-observation.ts`. Durable admission, the source and form
constants and the reset port are `@durable-agents/host-session`, which owns the writer. The
composition root wires the two; one `LoopHygiene` instance serves the wrap and the reset port.
`host-session` imports no `host-tools` type.

**Contracts.** `loop-hygiene.ts` exports `LOOP_HYGIENE_THRESHOLDS = [3, 5, 8] as const`,
`LOOP_HYGIENE_PREVIEW_CHARS = 500`, `LOOP_HYGIENE_MAX_SESSIONS = 256`,
`LOOP_HYGIENE_EXTENSION_NAME = "loop-hygiene"`, the `LoopHygieneOptions { thresholds?; previewChars? }`
constructor seam (test-only; no validator, no factory option) and `isNestedToolCall(callId)` from
`code-mode-results.ts`. `host-session` exports `LOOP_HYGIENE_CONTEXT_SOURCE = "loop-hygiene"` and
`LOOP_HYGIENE_CONTEXT_FORM = "loop-check"`. Three things share the token `loop-hygiene`: the extension
name, the context source, and the `CONTEXT_LABELS` key. Only the source and the label key must stay
equal; the extension name is independent.

**Chain lifetime.** One `Map<string, Chain>` keyed by the internal decimal conversation id, bounded at
`LOOP_HYGIENE_MAX_SESSIONS` with insertion-order eviction (`Map` order: delete the oldest key when a
new session would exceed the bound). The bound is a determinism device for the eviction test, not a
capacity claim. A reader admission deletes the session's entry; an evicted session starts a clean
chain. No timer, no document, no journal, no close hook.

## Non-Functional Requirements

The critical non-functional risk is the one durable read plus one write on the tool path, so this
section is required.

- **Per-call cost.** Every counted call canonicalises its arguments (time proportional to the argument
  size the schema allows) and hashes the result. A firing threshold additionally does one surface read
  (`writer.visible`) and one write submission, both awaited on the tool's call path. At most three such
  admissions occur per chain.
- **Maximum reminders.** Three per chain (counts 3, 5 and 8); a reader admission starts a new chain.
- **Slow or hung admission.** The seam has no timeout and this design adds none. The tool call waits for
  the submit to return, not for the queued entry to be placed. A store that hangs holds that one tool
  call open; the run's abort is the only backstop, and the hook's failure path cannot fail the tool.
- **Memory.** One digest and one integer per tracked session, capped by `LOOP_HYGIENE_MAX_SESSIONS`.

## Alternatives Considered

- **A Pi `tools/post-execute` listener, as DSH does.** Not available: this host composes tools as
  registrations and wraps, and the sweep already recorded that the guard family's waterfall is a plugin
  platform feature with no local analogue.
- **Count inside the existing result-boundary tap**, where `withNestedResultObservation` already visits
  most tools (`code-mode-results.ts:24-29`). Its coverage is the `boundedCandidates` middle set plus
  the bounded and sanitized sets (`index.ts:932-960`), not `coveredTools`, and it hides a policy inside
  a bounding wrap. The dedicated extension keeps one concern per slot, one tested position and the
  hook seam.
- **Count inside the file-observation wrap.** It sits inside the gate and would miss a gate refusal,
  and it covers only `read`/`write`/`edit` and simple shell reads.
- **A prompt section telling the model not to repeat identical calls.** No counting and no per-call
  evidence; the text would cost tokens on every request and say nothing about the specific call.
- **Blocking at a high threshold.** Contradicts "advisory", overrides a deliberate repeat, and puts a
  loop heuristic into the refusal path the permission gate owns.
- **A settings section for thresholds, includes and excludes.** Ruled out by the roadmap's fixed counts
  and the sweep's stay-out line.
- **A raw last-call string instead of a digest.** Exact, but unbounded per session unless truncated,
  and truncation changes identity silently; the digest is exact at constant size.
- **Same-tool-only identity, a set of the last N calls, or a window of recent calls.** Same-tool-only
  widens the accepted false-positive class to every repeated tool; the set and the window would catch
  A-B-A and the mixed-progress loop, which is the successor-row question the user kept out of this
  design (Non-Goals).
- **A changed-result signal** that compares the repeated call's composed output and demotes a poll whose
  result moved. It does not catch the mixed loop, couples the detector to output shape, and the user
  kept the copy and the detector as they are.
- **Keeping the chain in `host-session` beside the writer** and handing `host-tools` one `onRepeatCall`
  seam, which would delete the returned instance and the structural port. It would give `host-session`
  a second detector and move a tool-surface concern into the session package; the port is the same
  structural shape `FileObservationHooks` already uses.
- **Keeping a coalesce key per session (or per `(tool, count)`).** A key buys replacement of a pending
  draft and brings the withdrawal race with it. Two identical calls cannot cross the same threshold
  twice, so each threshold is one write and needs no key.
- **Counting nested Code Mode calls.** A program calling a tool in a loop is not a stuck model, and one
  script can trip three thresholds in a single call.
- **Hiding the row in Chat** (D1's rejected answer). The entry stays model-visible and committed while
  the transcript suppresses it, which makes it the first record the reader is never shown and needs a
  source-keyed rule in the layout.
- **Drawing the reminder as a `notice`/`relay` row.** That row is the Turn opener for a delivered
  notice, and a reminder inside a running Turn must not open one.
- **Projecting `form` for `loop-hygiene`** with a new `sourcedContextProvenanceOf` arm. The arm would
  set `data-chat-context-form` for a fact the row does not read; D1 takes the form-less path.
- **Softening the detailed copy for the poll case.** The user confirmed the copy verbatim; the poll
  false positive is accepted with its cost, and a second copy variant is not built.
- **Clearing the chain when the reader's entry is placed.** The submit path reports placement for its
  own entry but not for the later placement of a queued one, so this would add an observer seam; D2
  clears at admission instead.
- **Deriving the chain from the committed log.** It would survive restarts, but it re-reads the active
  surface or a bounded log page on every tool call, needs a new fold owner on the request path, and
  would still need the same reader-admission reset. The process-local record is one digest and one
  integer per session; the durable record this design keeps is the reminder itself, which is what root
  `AGENTS.md`'s "anything a model can see must be reconstructable from the committed session log"
  requires.
- **A process-lifetime epoch in the log**, seeding the chain after the last reader admission. It trades
  a new writer, a log-tail reader on the first observe, and a position comparison for the one gentle
  row a restart repeats; the record names the limit instead.
- **A pending retry for a dropped reminder.** It adds a queue and a second lifecycle for a loss whose
  cost is one skipped threshold, and the next threshold still fires.
- **Seeding the chain from the newest `pi.user` on admission.** It puts a durable read on the reset path
  to close a case Non-Goals names as a limit.

## Detailed Implementation Plan

Phasing keeps the tree buildable at each checkpoint: steps 1–4 build `host-tools`; 5–9 build
`host-session` without changing its dependency direction; 10–13 wire the backend; 14 is the client; 15
is documentation; 16 is landing with this implementation.

1. **`packages/host-tools/src/loop-hygiene.ts` (create).** The constants above; `interface
   LoopHygieneOptions { readonly thresholds?: readonly number[]; readonly previewChars?: number }`
   (constructor test seam only; no validator); `interface RepeatCall { readonly sessionId: string;
   readonly tool: string; readonly count: number; readonly text: string }`; `interface Chain { digest:
   string; count: number }` (internal); `interface LoopHygieneHooks { readonly onRepeatCall?: (repeat:
   RepeatCall) => void | Promise<void>; readonly onRepeatCallError?: (error: unknown, repeat:
   RepeatCall) => void }`; `class LoopHygiene` with `constructor(options: LoopHygieneOptions = {})`,
   `observe(sessionId: string, tool: string, args: unknown): RepeatCall | undefined` and
   `reset(sessionId: string): void`; `canonicalToolArguments(args: unknown): string`; and
   `withRepeatCallObservation(tool: ToolRegistration, hygiene: LoopHygiene, hooks: LoopHygieneHooks =
   {}): ToolRegistration` — the bare form `withFileObservation` uses (`file-observation.ts:258-399`),
   not a generic. The wrap returns the tool unchanged when `onRepeatCall` is absent and reports a
   throwing or rejecting hook through `onRepeatCallError`; with no reporter it swallows, like
   `notifyTouched`. Observed in a `finally`, so a throwing tool still advances the chain; `observe`
   increments before the hook.
2. **`packages/host-tools/src/loop-hygiene.test.ts` (create).** The chain state machine (same digest
   increments, a different digest restarts at 1); property-order insensitivity, array-order sensitivity
   and the `undefined`-property rule; thresholds firing at exactly 3, 5 and 8 and never at 9, driven
   through the constructor seam; the gentle form at the first threshold and the detailed form at the
   next two; the preview cap, its `… (+N more code points)` marker, and one astral character at the cut
   asserted by `Array.from(preview).length` rather than a split; a throwing tool still counted; a
   throwing and a rejecting hook reported through `onRepeatCallError` and not rethrown; a non-object
   argument stringified as-is; `reset` clearing one session's chain only; an over-bound map evicting its
   oldest session; a second `LoopHygiene` over the same session id and call reporting `count === 1`.
   `LoopHygieneOptions` defaults are the exported constants, so an empty options object is the
   production shape; an out-of-range threshold or preview is a test bug, not a validated input.
3. **`packages/host-tools/src/index.ts` and `code-mode-results.ts` (modify).** `HostToolsOptions` gains
   `onRepeatCall?: (repeat: RepeatCall) => void | Promise<void>` and `onRepeatCallError?: (error:
   unknown, repeat: RepeatCall) => void`, in their own JSDoc block after `onFileTouchedError`
   (`:277-285`) and independent of `hostSettings`. Construct `new LoopHygiene()` before any extension is
   built. Build the loop extension after `coveredTools` exists (`:977-981`) and add it as the last item
   of the existing splice: `extensions.splice(extensions.length - 1, 0, executionMode, commandFloor,
   loopHygieneExtension)`, updating the splice comment (`:962-966`) so the floor is no longer described
   as second-to-last. Return the instance on `HostTools` beside `permissionMirror` (`:454`, `:1015`).
   Export the module's values and types in one block beside the `file-observation` block (`:82-83`):

   ```ts
   export {
     LOOP_HYGIENE_EXTENSION_NAME,
     LOOP_HYGIENE_MAX_SESSIONS,
     LOOP_HYGIENE_PREVIEW_CHARS,
     LOOP_HYGIENE_THRESHOLDS,
     LoopHygiene,
     canonicalToolArguments,
     withRepeatCallObservation,
   } from "./loop-hygiene.js";
   export type { LoopHygieneHooks, LoopHygieneOptions, RepeatCall } from "./loop-hygiene.js";
   ```

   In `code-mode-results.ts`, export `isNestedToolCall(callId: string): boolean` and use it in place of
   the inline `includes("/")` at `:29`; the template at `:78` still builds `${api.callId}/c${id}` and is
   not a nesting check.
4. **`packages/host-tools/src/index.test.ts` (modify).** Move the three tests that pin the old order:
   `:597` (codemode visibility), `:862-865` (execution mode; its `policy = extensions.at(-3)` becomes
   `at(-4)`, the `wrapFor` lookup is unchanged) and `:1737-1742` (command floor). After the insert the
   tail is `[…, executionMode, commandFloor, loopHygiene, boundary]`: assert
   `at(-1) === "tool-result-boundary"`, `at(-2) === LOOP_HYGIENE_EXTENSION_NAME`,
   `at(-3) === COMMAND_FLOOR_EXTENSION_NAME` and `at(-4) === EXECUTION_MODE_EXTENSION_NAME`, keep
   `indexOf("permission-gate") < indexOf(COMMAND_FLOOR_EXTENSION_NAME)`, and add
   `indexOf("permission-gate") < indexOf(LOOP_HYGIENE_EXTENSION_NAME)` (the loop wrap is outside
   the gate even though its array slot is later; the array is applied inner to outer). Assert the
   loop extension wraps
   every composed name — `installedToolNames(opened.surface)` plus `APP_INSTALLED_TOOL_NAMES`
   (`index.test.ts:843`, `:1551`), deduplicated by name. Add `onRepeatCall` and `onRepeatCallError` to
   `OpenSurfaceOptions` and pass them through. The fixture opens the gate with the real broker and the
   loop hooks: `openSurface(createPromptRegistry(), { decisions: new Decisions(), onRepeatCall,
   onRepeatCallError })`; `onRepeatCall` records into an array and `onRepeatCallError` records the error
   and repeat. The gate-refusal case composes the real order — `wrapOf(surface, "loop-hygiene",
   "write")(wrapOf(surface, "permission-gate", "write")(fakeTool("write", …)))` — with `api.snapshot`
   returning `{ preset: "read-only" }`; the pass oracle is a `permission_denied` error result whose text
   is unchanged and whose third call records `count === 3` with the gentle copy. The nested case calls
   the same wrap with `api.callId = "call-2/c0"` three times and asserts the hook recorded nothing (the
   gate case is not nested). The throwing-hook case uses a hook that throws and asserts
   `onRepeatCallError` received the error, the tool result is still `ok`, and `loopHygiene` is returned
   on the surface.
5. **`packages/host-session/src/conversation-context.ts` (modify).** Export
   `LOOP_HYGIENE_CONTEXT_SOURCE` and `LOOP_HYGIENE_CONTEXT_FORM`; add `admitLoopReminder` with the
   structural parameter, delegating to `admitNotice` with no key; make `admitNotice`'s `coalesceKey`
   optional; add `resetLoopHygiene(sessionId): void` and `loopHygiene?: { reset(sessionId: string):
   void }` to `HostConversationContextOptions`, with a comment that `LoopHygiene` satisfies it
   structurally and that this package imports nothing from `host-tools`. The port's failures reuse
   `this.report`. With `exactOptionalPropertyTypes`, the unkeyed call site must omit the property rather
   than pass `undefined`: `{ ...(coalesceKey === undefined ? {} : { coalesceKey }), surface }`.
   `admitMemorySnapshot` and the working-directory notice in `apps/backend/src/open/tool-surface.ts`
   keep their keys and are the keyed callers.
6. **`packages/host-session/src/index.ts` (modify).** Re-export the two constants from
   `conversation-context.js` in the admission block beside `SOURCED_CONTEXT_KIND` (`:126`).
7. **`packages/host-session/src/submit.ts` and `submit.test.ts` (modify).** Insert
   `conversationContext?.resetLoopHygiene(String(conversation.id));` after the `ensureSessionContext`
   block (`:52-54`) and before `conversation.submit`. Extend the existing `FakeConversationContext` with
   `resetLoopHygiene(sessionId)` and a `resets` list, and give `FakeConversation` a shared order record;
   the test asserts the order is `["ensure", "reset", "submit"]` and that a queued submit clears the
   chain. The call is before `conversation.submit`, not after `inputOf`.
8. **`packages/host-session/src/queue.ts` and `queue.test.ts` (modify).** In the `steer` arm, reset as
   the arm's first statement, before `runIsLive` (`:72`); in the `edit` arm, before `withdraw` (`:93`).
   The tests extend the existing fake conversation context (`queue.test.ts:207-216`) and assert a
   successful steer and edit both reset, that a `SteerUnavailableError` still does, that an edit whose
   `withdraw` throws `QueueItemNotFoundError` has already reset, and that an unknown id
   (`QueueItemNotFoundError` before the arm) does not.
9. **`packages/host-session/src/loop-hygiene.test.ts` (create).** Drive `HostConversationContext` with a
   fake `SessionRuntime` and a fake conversation whose `submit` returns
   `{ id, wait: () => Promise.resolve({ status: "done" }), abort: async () => "aborted" }` (the pattern
   in `instruction-policy.test.ts:73-99`, without its malformed policy). Give the conversation a
   non-empty surface (`[{ id: 10 }, { id: 20 }]`) so the request id is asserted in full:
   `da.context:loop-hygiene:loop-check:<sha1(text)[:16]>:10-20`, with the empty-surface `?? 0` left as
   the absent-surface rule rather than the test fixture. Assert the recorded draft's entry kind,
   `data.source === "loop-hygiene"` (the cross-check of the client label literal), `data.form`,
   `data.tool`, `data.count`, its model text and the request id; that two firings call `submit` twice
   and leave no pending draft (the unkeyed path does not coalesce); a `visible` rejection is silent; a
   submit failure is reported once by the writer and is not rethrown to the tool; an `unanswered`
   settlement is silent; an unknown session a silent no-op; `resetLoopHygiene` passing exactly the
   string it was given, a throwing port reported and swallowed, and a missing port a no-op.
10. **`apps/backend/src/open/tool-surface.ts` (modify).** Wire the pair where the file-touch pair is
    wired (`:166-167`): `onRepeatCall: (repeat) =>
    conversationContext()?.admitLoopReminder(repeat.sessionId, repeat)` (the `?.` drops a call made
    before the runtime resolves) and `onRepeatCallError: (error) => report(error)`. No
    `requireConversation`, no `runtime()` resolution: the detached method resolves the conversation
    itself. `admitLoopReminder` swallows its own failures, so `onRepeatCallError` sees only a host bug.
11. **`apps/backend/src/open/runtime.ts` (modify).** Pass `loopHygiene: deps.hostTools.loopHygiene` into
    the `new HostConversationContext({ … })` call (`:298`). `deps.hostTools` is the `HostTools`
    `apps/backend/src/host.ts:290` opens and passes to `openHostRuntime` (`:388`), the same value
    `runtime.ts:285` already reads through `permissionMirror`.
12. **`apps/backend/src/tools/test-harness.ts` (modify).** `ToolHarnessOptions` gains `onRepeatCall` and
    `onRepeatCallError`, passed straight into `createHostTools` (`openToolHarness`, `:188-222`), and
    `ToolHarness` gains `readonly loopHygiene: LoopHygiene` from the surface, so the suite can use the
    same instance as the reset port.
13. **`apps/backend/src/tools/loop-hygiene.test.ts` (create).** A real-harness test over
    `openToolHarness`. Keep `let owner: HostConversationContext | undefined`, pass
    `onRepeatCall: (repeat) => owner?.admitLoopReminder(repeat.sessionId, repeat)`, and after the
    harness opens assign `owner = new HostConversationContext({ runtime: opened.harness, context:
    BACKGROUND_CONTEXT, loopHygiene: opened.loopHygiene, … })` with the cast options
    `instruction-policy.test.ts:86-99` uses for prompt, instructions, `windowOf` and skills. Case 1:
    four scripted identical `grep_files` turns; the third call is not refused, exactly one committed
    `da.context` entry with source `loop-hygiene` and form `loop-check` appears in
    `conversation.context(BACKGROUND_CONTEXT)`, its text is the gentle form, the fourth result equals
    the first result (the oracle), and the request after the third result carries the reminder (the
    scripted reply captures each `TranscriptContext`). Case 2: three identical writes to an existing
    file the session has not read, each refused by `withFileObservation` with `FS_NOT_OBSERVED` and the
    "read it first" text; the entry committed on the third proves the chain advanced. The reader-reset
    case is dropped: the harness never routes through `submitText` (CR5-1), so the reset trigger is
    proved by step 7's submit unit and step 9's port test; step 13 keeps the wrap→admission path.
14. **`packages/client-chat/src/ui/chat-context-row.tsx`, `packages/client-transcript/src/layout.test.ts`,
    `packages/client-chat/src/ui/chat-context-row.test.tsx` (modify).** Add `"loop-hygiene": "Loop
    check"` to `CONTEXT_LABELS` (the literal is the one duplicate, because `client-chat` cannot import
    `host-session`; the step 9 source assertion is the cross-check, and the card test is the check). Pin
    the layout with two cases built on the file's `sourcedContext(id, source, form?, text?)` helper: a
    `da.context` entry whose projected context is `{ source: "loop-hygiene", producer: "host",
    timestamp }` with no form, and the same entry carrying `form: "loop-check"`; each draws exactly one
    `context` row, no notice and no Turn opener, proving the routing is form-independent. The card test
    renders the gentle text and asserts one `context` row, `data-chat-context-source="loop-hygiene"`,
    no `data-chat-context-form`, no `[data-chat-context-summary]`, queries the disclosure by role and
    accessible name (`/context injection.*loop check/i`), and clicks that same button to find the model
    text.
15. **`packages/host-tools/README.md`, `packages/host-tools/src/README.md`,
    `packages/host-session/README.md`, `docs/architecture.md`, `createHostTools`'s JSDoc (modify).** The
    package README owns the wrapper order: replace its Invariants sentence "The result-boundary
    extension is last and the command floor second-to-last" with "The result-boundary extension is
    last, the loop-hygiene extension next-to-last, and the command floor immediately inside it"; add
    that the loop check's copy is per-call evidence, not a prompt section. `src/README.md:16` replaces
    its own "The result-boundary extension is last in the returned array and the command floor
    second-to-last" sentence with a link to the package README's Invariants. The session README names
    the admission, the source/form constants and the reset port only; the dependency-direction rule
    stays with `docs/architecture.md#dependency-direction` (`:131`). The architecture table's `Tool
    wrapper` cell (`docs/architecture.md:67`) gains `loop-hygiene.ts` and a link to the package README;
    replace its sentence "The result-boundary wrap stays last in the factory, and the command floor
    sits immediately inside it (second-to-last)" with a pointer to the package README instead of
    restating the order. `createHostTools`'s JSDoc (`index.ts:113-121`) is the second order sentence:
    replace "The command floor sits immediately inside it (second-to-last)" with the boundary / loop
    check / command floor order, and add the per-call-evidence sentence there.
16. **Landing, with the implementation.** Remove the LOOP-1 row from `docs/roadmap.md:40`, and rewrite
    LOOP-2's `Source` cell from "same as LOOP-1" to "sweep #2 record" so the shared source does not
    dangle. Correct the "already on the roadmap" cross-reference at
    `docs/reference/dsh/tool-pipeline.md:331` by dropping the shipped repeat-call reminder from its
    list. Set the header to `Status: implemented` and run `pnpm run update-design-sitemap` after the
    header edit.

## Verification Plan

- `vp check` and `vp run test`; `pnpm verify` before completion. Focused suites:
  `packages/host-tools/src/loop-hygiene.test.ts`, `packages/host-tools/src/index.test.ts`,
  `packages/host-session/src/loop-hygiene.test.ts`, `packages/host-session/src/submit.test.ts`,
  `packages/host-session/src/queue.test.ts`, `apps/backend/src/tools/loop-hygiene.test.ts`.
- Step 13 proves CUJ 1 and CUJ 2 end to end: the fourth call is not refused, the gentle entry commits
  and reaches the next request, and an `FS_NOT_OBSERVED` refusal still advances the chain. Its dropped
  reader case is covered by step 7's submit unit (the reset call) and step 9's port test (the chain
  delete); no harness suite can route reader input through `submitText` (CR5-1).
- Step 14 proves D1: the form-less entry and the `loop-check`-form entry each draw one `context` row,
  never a `notice`/`relay` opener; the card reads `Context injection · Loop check` and discloses the
  text.
- Step 2 proves the chain is process-local and the map bound.
- `vp run verify-designs`, `vp run verify-md-links` and `pnpm run update-design-sitemap` for the design
  and its neighbours; the header changes to `implemented` in step 16.

## Risks and Mitigations

- **A reader finds the quiet `Loop check` row noisy.** Trigger: a reader report of the row. Action:
  D1 is the decision; the row is consistent with every other sourced context and is not changed here.
- **A legitimate byte-identical poll draws a reminder (CUJ 6), and the detailed copy says it is not
  making progress.** Trigger: a reader report of a poll-caused row. Action: accepted; the user
  confirmed the copy, and the call is not blocked.
- **A refused call is not counted.** Trigger: a stuck loop of one refused call that logs no reminder.
  Action: step 4's gate-refusal case drives the refusal through the outer loop wrap and asserts the
  third count; the name-and-index tests pin the wrap's position.
- **A hook or admission failure hides one reminder.** Trigger: the log's `loop-hygiene` entries are
  missing a threshold in a 3/5/8 sequence. Action: the count advances before the hook runs and the
  next threshold still fires; the writer reports a submit failure, so the loss is one skipped
  threshold.
- **One awaited read plus one submit per firing adds latency to the tool call.** Trigger: a measured
  tool-call latency regression. Action: it fires at most three times per chain and admits rather than
  settles; a failure is reported instead of failing the tool.
- **After the eighth call the loop is silent (D3).** Trigger: a log showing eight or more identical
  calls in one run. Action: detection keeps counting and the reader sees the earlier rows; nothing
  bounds the loop today other than a reader interrupt, and HERM-2 (roadmap row `HERM-2`) is the
  undecided bound.
- **A same-step fan-out of identical read-only calls reaches a threshold.** Trigger: three identical
  calls in one step. Action: accepted; the chain has no round id (TT-3), so it counts observations in
  completion order (CUJ 8), and the calls are identical and the reminder is advisory.
- **A restart starts a clean chain, so a resumed loop's third call draws the gentle form again.**
  Trigger: a duplicate gentle row after a restart. Action: accepted; it is named in Non-Goals and D2
  and the cost is one quiet row.
- **A compaction after the third call removes the reminder for the rest of the run.** Trigger: a stuck
  run whose log shows a `loop-check` before a compaction and none after. Action: accepted; the
  required-context guard (`requiredUserMessages`) re-injects only its own required texts, so the
  `loop-check` entry is window-scoped, not turn-scoped.
- **The `/`-in-`callId` rule is Pi's.** Trigger: a Pi change to the nested id shape. Action: both
  tests fail together; the one exported `isNestedToolCall` predicate is the single rule.
- **A Pi retry that replays a call id counts one extra call.** Trigger: a retried call in the log.
  Action: accepted; the thresholds make one extra call harmless.
- **The detailed preview commits the tool's arguments durably.** Trigger: a reader inspecting the
  entry's data. Action: accepted; the arguments are already committed in the `pi.tool` call entry, the
  preview is capped at 500 code points, and the entry is bound for the reader like every sourced
  context.
