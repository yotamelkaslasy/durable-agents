# Hermes Agent: the tool registry, toolsets, guardrails and the tool delta

How HA registers a model-facing tool, when it is offered, how a call is guarded, bounded and scheduled,
and which backends can execute it. Citations are repo-relative to the HA checkout
(`/home/you/.hermes/checkouts/hermes-agent-109fd8161a`, revision `109fd8161a`) unless prefixed `da:`;
DA line numbers were read from the working tree at `c8d6647`. Read [the README](./README.md) first.

**Since `2bd378ed1b`:** the guard split into eight modules (`tools/approval_{context,detection,floors,smart,yolo}.py`,
`approval_{gateway_wait,human_wait,prompt}.py`), Tool Search stopped being budget-gated (`should_activate`
is true for any deferrable tool, `tools/tool_search.py:204-213`), a desktop terminal batch can pre-answer its
own approvals (`agent/terminal_approval_batch.py:1-7`), and `register()` rejects a malformed schema at
registration (`tools/registry.py:745-757`). The static toolset table is **57** entries, not 59.

## Headline

1. **TT-3 · DA bounds each result and never the round.** HA's `enforce_turn_budget` spills the largest
   non-persisted results of one batch until a 200,000-character aggregate is met
   (`tools/budget_config.py:14` — `DEFAULT_TURN_BUDGET_CHARS: int = 200_000` — and
   `tools/tool_result_storage.py:488-519`, called from `agent/tool_executor.py:1211-1225`). DA's 24 KB
   per-result cap is well under HA's, but ten 24 KB results in one round still stack to 240 KB unseen.
2. **TT-1 · Deferred loading is still the one mechanism that changes DA's shape**, and its activation rule is
   now *any* deferrable tool, not a context threshold (`tools/tool_search.py:204-213,344-379`). With no MCP
   client there is nothing to defer, so the candidate remains a decision, not a task.
3. **TT-2 and TT-7 landed.** The command floor and the result-cleaning boundary shipped in `f4c91b0` —
   five hardline classes refused under every preset (`da:packages/host-tools/src/command-floor.ts:34-40`) and
   invisible-character stripping before the bound (`da:packages/host-tools/src/result-text.ts:46-52`).

## 1. Registration, discovery and shadowing

A tool module calls `registry.register(...)` at import; `discover_builtin_tools()` finds it by AST.

| Rule | Contract | Cite |
| --- | --- | --- |
| Discovery scope | flat `tools/*.py` plus `tools/<pkg>/tool.py`; `__init__.py`, `registry.py`, `mcp_tool.py` skipped; a package without `__init__.py` is skipped with a warning because a wheel would drop it | `tools/registry.py:112-118,141-148` |
| What counts | a module-body `registry.register()`, or one inside a module-level `for`; a text prefilter skips `ast.parse` | `:84-110` |
| Cache | verdicts memoized on disk by `(mtime_ns, size)`; a mismatch re-scans that one file; atomic best-effort write | `:121-175` |
| Failure | an import error is caught per module, logged, and does not stop the others; safe-worker mode imports three modules by name and nothing else | `:126-134,169-175` |
| Schema validation | a non-dict `schema` or non-dict `schema["parameters"]` raises at registration, naming the tool — a bad plugin schema would otherwise 400 every request of a turn | `:745-757` |

**Shadowing.** Registration is keyed by tool name in a per-profile map over one global map.

- A same-toolset re-registration **silently replaces** — how an MCP refresh repaves its own tools; the sorted
  candidate list exists only so import order is stable (`:112-118,777-799`).
- A **cross-toolset** shadow is rejected with an error log unless the caller passes `override=True`; with it the
  override proceeds with an INFO line (`:777-799`). A plugin shadowing a built-in needs `override=True` **and**
  `plugins.entries.<id>.allow_tool_override: true`, else `PermissionError` (`:764-786`). A plugin also cannot
  shadow a *global* tool into its own scope without `override=True` (`:764-776`).
- Every mutation bumps `registry._generation`, which keys every downstream memo (`:804-812`).

**Our state:** DA has no registry to discover into. `createHostTools` installs one fixed list of Pi
`ToolRegistration`s and a new tool is a code change to that list plus a classification row
(`da:packages/host-tools/src/index.ts:357,785-826`; `da:packages/host-tools/src/classification.ts:65`),
with one loud guard: a second factory call against the same registry fails rather than merging
(`da:packages/host-tools/src/index.test.ts:383`). Shadowing is not expressible because names are unique by
construction. HA's discovery solves a plugin/MCP problem DA does not have; the transferable half is the shadow
rule (TT-4).

## 2. Availability gating and its cache

`check_fn` is a zero-arg predicate probed when definitions are built (`:922-950`). The cache is the contract.

| Behaviour | Value | Cite |
| --- | --- | --- |
| Memo + TTL | one probe per distinct `check_fn` per build; 30 s cross-call TTL keyed `(fn, profile_scope)`; 512 entries, FIFO eviction | `tools/registry.py:258-267,377-391,457-461` |
| Failure grace | a failure within 60 s of a success serves the **last-good True** and caches nothing; the served verdict is reused ≤5 s, so a timing-out probe runs ≤12 times per window | `:413-421` |
| Raise | logged, verdict `False`; an `UnscopedSecretError` with no scope active is a debug line, not a traceback | `:346-375` |
| Invalidation | clears all four maps and bumps the epoch | `:464-473` |
| Read-only reader | `get_cached_check_fn_result()` never probes, so a dashboard cannot trigger network work | `:475-485` |
| Core regression | a core tool available earlier this process that now drops logs a once-per-probe WARNING naming it, because a dropped core tool is in neither the schema nor the Tool Search catalog | `:401,428-437` |

**Our state:** availability is decided at composition, not per turn — a seam passed to `createHostTools`
installs its tools, a seam omitted does not (`da:packages/host-tools/src/index.ts:417` terminals, `:483-495`
goal/skills/reload, `:525` subagents, `:579` lsp). Right shape for one local user: no probe, no cache, no flake
window — but no recovery either. A terminal backend that dies after open leaves six tools whose every call
fails. HA's grace window is the mechanism DA lacks and does not need until a seam becomes remote.

## 3. Toolsets, postures and platform presets

A toolset is `{description, tools, includes}` plus optional `platforms`/`posture`; `_ts()` and `_bundle()` build
them and 57 exist in the static table (`toolsets.py:46-58,70-233`).

- `resolve_toolset` recurses `includes` with a `visited` set; a diamond or cycle returns `[]` silently
  (`:355-384`).
- `all`/`*` spans every toolset **except** those carrying `platforms` — a session platform gets a gated toolset
  only when its config names it (`:372-379`, `TOOLSET_SESSION_PLATFORMS` at `:236`).
- Disabled toolsets are subtracted **last**, after every composite re-adds them (`model_tools.py:349-355`);
  disabling a `hermes-*` bundle or a `posture` toolset removes only its non-core delta and says so once per
  process (`:307-331`).
- Resolution is memoized on `(name, include_registry, registry generation, profile scope)`; the scope is in the
  key because `mcp-<server>` resolves per profile overlay (`toolsets.py:332,366-399`).
- `coding` is a **posture**: a flat 23-name list (`_core_without` four tools and every `kanban_*`), flagged
  `posture=True` so it is auto-selected in a code workspace and never recovered into platform config
  (`:60-62,176-181`). `_HERMES_CORE_TOOLS` is 41 names shared by every platform bundle (`:11-36`).
- `toolset_distributions.py` samples toolsets by percentage for batch data-generation runs, including
  `"browser+search"` compounds that roll once (`toolset_distributions.py:18-46,67-93`).

**Our state:** absent. No named bundles, no includes, no posture, no subtraction order; the only scoped set is
`childExcludedTools` (`da:packages/host-tools/src/index.ts:568-579`), applied when a child agent is created.
A settings-level "which tools does this session get" would be a new product surface and nothing in DA's UI asks
for one. The distribution sampler is the batch runner in a smaller shape — out of scope by rule.

## 4. Schema assembly: filtering, dynamic rewriting, dialect swap

`get_tool_definitions` is the one provider (`model_tools.py:227-271`). Order: resolve the name set →
`registry.get_definitions` (applies `check_fn`, injects `name`, merges `dynamic_schema_overrides`) → **dynamic
rewriters** → schema sanitizer → Tool Search assembly, last (`:522-563`).

The rewriters are the transferable idea: each receives the definition plus a snapshot of the names that survived
filtering, taken before any rewrite, so no rewriter can reference a tool another one drops
(`:477-506`).

| Rewriter | Effect | Cite |
| --- | --- | --- |
| `execute_code` | rebuilds the schema listing only sandbox tools that are available | `:367-373` |
| `browser_exec` | **drops the tool** when `terminal` is absent — a session without host execution must not regain it through the browser | `:395-400` |
| `browser_*`, `browser_vault` | append a sentence naming a sibling only when that sibling is present | `:387-412,444-476` |
| `delegate_task` | rewrites the child-restriction line to the siblings actually present, or deletes the line | `:414-441` |
| `discord*` | `None` from the schema builder drops the tool | `:375-384` |

`dynamic_schema_overrides` shallow-merges a dict at every `get_definitions`; a raise falls back to the static
schema with a warning (`tools/registry.py:940-951`). Consumers: `text_to_speech`, `image_generate`, and `patch`,
which layers a V4A multi-file dialect onto the same tool for OpenAI-family mains only
(`tools/file_tools.py:1194-1238,1264-1286`).

**Our state:** no rewriter layer and no per-model schema. Pi's TypeBox schema is the contract, and a wrapper that
changed `parameters` would desynchronise the validator from the description. The one conditional text DA has is
the tool-guidance sections, which render empty when the request does not offer the tool
(`da:packages/host-tools/src/prompt-guidance.ts:6`; test at `da:packages/host-tools/src/index.test.ts:358`) — the
same goal without touching a schema. `patch`'s per-model dialect belongs to DSH `apply_patch` candidate 2.

## 5. Tool Search: the deferred catalog

When any deferrable tool exists, HA replaces the deferred schemas with three bridge tools and keeps the catalog
reachable by name.

| Tier | Condition | Model sees | Cite |
| --- | --- | --- | --- |
| 0 | nothing deferrable and no connector grant | every tool eager, no bridge | `tool_search.py:352-353,358-359` |
| 1 | a listing fits `min(threshold_pct% of context, listing_max_tokens)` | bridge + a name+description manifest, degrading per server to names-only | `:361-371` |
| 2 | names-only still over budget, or connector-only | bridge + one line per server | `:354-356,361-363` |

- Deferral is a **curated list**, not a core/deferrable split: the shipped default names 19 tools, **seven of
  them core** (`computer_use`, `session_search`, `image_generate`, `todo_list`, `process_manage`,
  `cronjob_manage`, `browser_vault`) plus eleven desktop tools (`hermes_cli/config_defaults.py:2000-2007`).
  `defer: []` keeps everything eager; an unregistered or bridge name never defers (`tool_search.py:150-163`).
  `clarify` is deliberately absent from the list: an A/B showed deferring it collapsed structured-clarify usage
  from 18/18 to 7/18 (`:142-147`).
- `tool_call` is **unwrapped before dispatch**: hooks, approval, guardrails and the activity feed all see the
  real tool name (`model_tools.py:931-947`). The catalog is rebuilt from the session's own toolset selection, so a
  restricted child cannot reach past its grant, and a name outside that catalog is refused with its real reason
  (`model_tools.py:739-743,766-768`). Arguments are validated against the deferred tool's concrete schema
  (`:770`).
- Caps: 7 queries, 10 describe names per call — 7 because the connector route answers 7 use-cases and 502s at 8
  (`tool_search.py:34-39`). Retrieval is BM25 over Snowball-stemmed name/source/description tokens, and a miss
  returns the connected sources instead of plausible noise (`tools/tool_search_catalog.py:1,43-55,118`).
- The stated cost: one extra round trip on a cold tool, no prompt-cache benefit for deferred schemas, no
  provider-native validation for them (`tool-search.md:252-281`).

**Our state:** DA's set is one flat array composed at open — 37 classified names, 36 installed on Linux
(`powershell` is platform-only) — fixed between requests, with the same `childExcludedTools` narrowing
(`da:packages/host-tools/src/classification.ts:65-480,489`). Pi resolves wraps by name, so a tool the host did
not install is simply skipped. With no MCP client (DSR-D1) there is nothing deferrable and HA's gate would never
fire here. TT-1.

## 6. The guarded execution order

One dispatcher, one order (`model_tools.py:897-995`):

| # | Stage | Failure behaviour |
| --- | --- | --- |
| 1 | argument coercion against the registered schema | originals kept when a repair is ambiguous (§8) |
| 2 | legacy alias mapping (`cronjob`→`cronjob_manage`, …) | — |
| 3 | Tool Search bridge resolve; a `tool_call` re-enters at 1 with the real name | inline error result |
| 4 | connector-name validation and session check | `tool_error` naming the expected shape |
| 5 | `tool_request` middleware | fail-open with the original args |
| 6 | agent-loop tool check (`todo_list`, `memory`, `session_search`, `delegate_task`) | stub error at the registry |
| 7 | `pre_tool_call` plugin hook, then ACP edit approval | `status="blocked"` with a reason |
| 8 | execution middleware → `registry.dispatch` → handler | handler exceptions become `{"error": …}` |
| 9 | `post_tool_call` observer, then `transform_tool_result` (first string return wins) | observer cannot alter the result; transform is fail-open |
| 10 | outer catch: sanitize the message, return a bounded error body | never raises to the loop |

Two facts differ from DA. **Approval is not a dispatcher stage**: it lives inside the tools that need it —
`terminal_tool` calls `check_all_command_guards`, `execute_code` calls `check_execute_code_guard`, a plugin
escalates through `request_tool_approval` (`tools/terminal_tool.py:141`, `tools/code_execution_tool.py:776-777`,
`tools/approval.py:1246-1274`) — so a new executing tool gets no approval unless its author remembers. And
**errors are strings with a 2,048-character cap** at both `tool_error` and the dispatch boundary, with a second
pass that re-parses a JSON `error` field, so a handler that `json.dumps` an exception cannot bloat history across
retries (`tools/registry.py:51-81,1003-1031`).

**Our state:** DA composes one ordered wrap chain where every policy is a tool wrapper and the result boundary is
outermost by contract (`da:packages/host-tools/src/index.ts:95-111`). Approval is a wrap, so a new mutating tool
is gated by being classified `mutating`, not by remembering a call (`da:packages/host-tools/src/permission.ts:114`)
— the safer inversion. The order itself is enforced by tests rather than by a runtime dispatcher:
`da:packages/host-tools/src/index.test.ts:407` (settings wrap), `:463` (sandbox outside observation, inside the
gate), `:1664` (the factory's wraps are exactly the classification table).

## 7. Approvals: floors, bypasses, provenance

HA's gate is a **floor stack, then a human-decision engine**, and the order is the contract
(`tools/approval.py:1276-1323`).

| # | Stage | Contract | Cite |
| --- | --- | --- | --- |
| 1 | isolated-backend skip | `docker` without host bind mounts, `modal`, `daytona`, `vercel_sandbox`, or a plugin backend declaring `skip_container_guards`; a Docker sandbox with host paths keeps the guards | `:1282,1161-1176` |
| 2 | **unconditional floors** | 12 hardline patterns, the runtime self-delete check, the `sudo -S` password-pipe guard, and the operator's `approvals.deny` globs — all before yolo / `mode: off` / cron approve-mode | `:1189-1212`, `tools/approval_detection.py:124-157`, `tools/approval_floors.py:23-42` |
| 3 | prepared batch decision | a desktop terminal batch may answer its own approvals ahead of execution; the floor still ran first | `:1289-1290`, `agent/terminal_approval_batch.py:219-247` |
| 4 | bypass | `--yolo`, session `/yolo`, `approvals.mode: off` | `:1294-1296` |
| 5 | permanent allowlist | exact text or glob; refused when the command is compound or reinterprets a quoted argument | `:1297-1298`, `tools/approval_floors.py:135-205` |
| 6 | findings | one primary pattern key plus every content-level rule, so an approved pipe-to-shell cannot wave through a credential upload in the same command | `:1311-1315` |
| 7 | provenance | a command that runs unprompted because an earlier decision covers it returns `pre_approved: [{description, scope}]`; it never decides anything | `tools/approval_provenance.py:11-49` |
| 8 | the human | plugin transport → gateway round-trip → pending → CLI prompt, one shared engine with per-flavour wording | `tools/approval.py:802-879,914-1010` |

Two supporting rules worth copying: a **consecutive-denial circuit breaker** (default 3 guardian denials per
session, then the deny text escalates to a hard stop; any approval resets it — `:64-117`), and **unattended
contexts resolve instead of parking** — `-q`, cron and notifier-blind platforms read `approvals.*_mode` and never
leave a card nobody can answer (`:712-730,775-798`). Silence is not consent: a timeout is a BLOCKED outcome, an
explicit deny says "do NOT rephrase or attempt the same outcome", and a withdrawn prompt fails closed without
attributing a refusal to the user (`:992-1010`).

The detector behind stage 2 is 114 `(regex, description)` pairs (`tools/approval_detection.py:416-695`): recursive
delete of root/system paths/home, Windows cmd/PowerShell, `mkfs`/`dd`/block devices, SQL DROP/TRUNCATE,
system-config overwrite, kill-all and fork bombs, pipe-remote-to-shell and its encoded variants, credential
upload, `tee`/redirect onto `.env`/`config.yaml`, `xargs rm`, `find -delete`, daemon redirects, self-termination,
`git reset --hard`, `chmod +x` then execute, `sudo` privilege flags.

**Our state:** **TT-2 landed in `f4c91b0`.** `da:packages/host-tools/src/command-floor.ts` refuses five closed
classes for `bash`/`powershell` under every preset — recursive delete of `/`, `$HOME` or the working tree
(including `.git`), `mkfs`, `dd`/redirect to a raw device, a fork bomb, system power (`:34-40,313-388`). It is
installed second-to-last, outside the permission gate, so `ask` cannot park an approval the floor would refuse
(`da:packages/host-tools/src/index.ts:803-806,818-826`; test at `da:packages/host-tools/src/index.test.ts:1525`).
The rest of HA's stack has no DA counterpart: three presets `read-only | ask | auto` read per call from a durable
document (`da:packages/host-tools/src/permission-gate.ts:70-108`), a child session refused rather than parked
(`SUBAGENT_APPROVAL_FIXED` at `:43-45`), and a typed refusal code (`command_floor`, `permission_denied`) that the
view maps to the row's `denied` outcome rather than a failure. No allowlist, no remembered grant, no provenance.
DA's answer to a destructive command remains confinement (`da:packages/host-sandbox`, `workspace-write` by
default), which is the right divergence to keep; what it cannot cover is `danger-full-access`, and what it cannot
explain is *why* a call ran unprompted.

## 8. Argument coercion

Schema-guided and conservative: a value changes only when the repair is unambiguous
(`tools/arg_coercion.py:21-87`). A bare scalar for an `array` schema becomes a one-element list, and a
JSON-encoded array string is parsed first, so `"null"` for a nullable field becomes `None`, not `["null"]`
(`:48-68`); `"42"`→42 and `"true"`→True while `inf`/`nan` and a decimal under `integer` stay strings
(`:217-230`); nested JSON-string normalisation applies only where the schema expects a container (`:113-170`);
unions are tried in order (`:173-184`); `null` is produced only where the schema permits it (`:187-198`).

**Our state:** absent by construction. Pi validates arguments against the tool's TypeBox schema *before* any
wrapper runs — the shell wrapper relies on exactly that (`da:packages/host-tools/src/shell-limits.ts:71-73`), so a
mis-typed argument is a rejected call, not a repaired one. The transferable lesson is narrow: accept a
JSON-encoded array where the schema says `array`, and nothing else.

## 9. Result bounds, truncation and cleaning

| Bound | Value | Cite |
| --- | --- | --- |
| Per-result default | 100,000 chars; `read_file` pinned to infinity to stop a persist→read→persist loop | `tools/budget_config.py:10-13` |
| MCP per-result | 50,000 chars, capped at the default so a small-context model still constrains it | `:20,56-60` |
| Per-turn aggregate | 200,000 chars, enforced after a batch, largest first | `:14`, `tools/tool_result_storage.py:488-519` |
| Head/tail split | 40% head / 60% tail around one `… [OUTPUT TRUNCATED - N … ] …` marker | `tools/tool_output_truncate.py:12-32` |
| `execute_code` | stdout 50 KB, stderr 10 KB, spill file hard-capped at 5 MB, 300 s, 50 nested calls | `tools/code_execution_tool.py:48-53` |
| Error body | 2,048 chars to the model, 8,192 kept in the log line, `… [truncated]` marker | `tools/registry.py:51-64` |
| Cleaning | ANSI/OSC/DCS stripped, C0/DEL stripped on display, Unicode TAG chars stripped except valid emoji tag sequences, bidi controls stripped from tool metadata | `tools/ansi_strip.py:46-97` |

**Our state:** DA's numbers are tighter and the spill contract is stronger: 24,000 bytes / 12,500 tokens inline,
16 KB head and 6 KB tail, an opaque 16-hex artifact id, and a `read_tool_output` that pages by byte window **or**
searches the whole artifact for a literal with a match cap and total count
(`da:packages/contracts/src/settings.ts:314-318`, `da:packages/host-tools/src/read-tool-output.ts:22-55`).
The cleaning half is closed in `f4c91b0`: `stripInvisibleText` runs on every result, bounded or not, and its
order is a contract — strip first, then redact, then measure, so the omission marker is never itself stripped
and the artifact holds exactly what the model read
(`da:packages/host-tools/src/bound-results.ts:105-107,144-149`, `da:packages/host-tools/src/result-text.ts:20-52`).
**GW-1 landed:** five named redaction rules plus an empty, typed exact-value registry, applied only to bounded
results — a whole-file `read` and a paged artifact are stripped, never redacted, because the reader asked to see
them (`da:packages/host-tools/src/redact.ts:46-149,189-197`, `bound-results.ts:117-131`). The remaining gap is
the **aggregate** (TT-3). HA redacts more shapes and can be switched off (`agent/redact.py:1-5,146`, applied per
producer at `tools/code_execution_tool.py:521` and `tools/mcp_tool_handlers.py:104`); DA redacts fewer, at one
boundary, unconditionally — the right trade for a committed log.

## 10. Parallel admission

Admission is **per call**, not per tool (`agent/tool_dispatch_helpers.py:183-209`). `_NEVER_PARALLEL_TOOLS` =
`clarify`, `manage_connections`, `manage_catalog`, `setup_beat`, `set_theme` — any one in a batch is a barrier
(`:30`). `_PARALLEL_SAFE_TOOLS` is an explicit read-only list; a tool not on it is a sequential barrier unless it
is an MCP tool whose server opted into `supports_parallel_tool_calls` (`:33-45`). Path-scoped readers share a
subtree while a writer conflicts with **any** overlapping reservation, so a batched read never observes
pre-mutation state (`:46-51`); a terminal command is classified by a destructive-command regex plus a redirect
check (`:52-65`); a V4A `patch` takes its scope from the patch body, never a decoy `path=`; and the planner peels
a `tool_call` bridge wrapper before admission so a deferred MCP tool keeps its concurrency (`:186-209`).

**Our state:** DA inverts the default — every installed tool is `sequential` unless `classification.ts` marks it
`readOnly`, and a declared mode is preserved (`da:packages/host-tools/src/index.ts:294-321`, the wrap at `:818-826`).
The same outcome HA reaches with two lists, expressed as one family in one table, with the safe failure
direction. No candidate.

## 11. Backends, browser and media

Backends are selected by `terminal.backend` over one `BaseEnvironment` ABC (`tools/environments/__init__.py`):
`local` (the host shell; an rc file that echoes, prompts or takes seconds taxes every shell start —
`features/tools.md:92-114`),
`docker` (one long-lived container per process, `/workspace` persists for that lifetime), `ssh`, the cloud
sandboxes `modal`/`daytona`/`vercel_sandbox`, and plugin backends whose `skip_container_guards` flag participates
in the approval decision (`tools/approval.py:1161-1176`).

The reusable contract in this family is the **coupling rule**, not the capability: `browser_exec` leaves the
schema when `terminal` is absent, because `check_fn` is process-wide and TTL-cached and cannot express a
per-session gate (`model_tools.py:395-400`) — the same gate cannot be written per session, so the tool is dropped
instead. Every capability itself (browser, vault, desktop, media) is rejected in §12 on egress or display grounds.

**Our state:** one local PTY backend, `bash` only, Linux and macOS; spawn-time confinement is the process boundary
for the terminal's life and a mode change is refused while any terminal exists
(`da:packages/host-terminal/src/backend.ts:1-25,47-48`, `service.ts:13-17`). DA's terminal is a second exec path
with **no per-command escalation inside it** — the same residual HA accepts. Every capability in the paragraph
above is absent: no browser, no display, no media route, no vault, so the coupling rule has no pair to bind.

## 12. The catalog delta at this pin

Parity first, so the table carries only absence: `read_file`/`write_file`/`patch`/`search_files`
(`read`/`write`/`edit`/`list_files`/`glob_files`/`grep_files`), `terminal` (`bash`), `process_manage`
(`job_*` + `terminal_*`), `todo_list` (`todo_write`), `clarify` (`ask_user_question`), `delegate_task` (the six
subagent tools), `execute_code` (`codemode`), `skills_list`/`skill_view` (`skill`), `session_search` (absent;
candidate **SKL-8**, §9 of [skills-memory-and-search.md](./skills-memory-and-search.md)), `present` and
`read_tool_output` (DA-only). Measured at this pin: **68** built-in tools from **42** registering
modules (`discover_builtin_tools()` over a 300-file `tools/`, run here), across 57 toolsets and 41 core names.

| Family at this pin | Pass 1 | Verdict |
| --- | --- | --- |
| `tool_search` `tool_describe` `tool_call` | named | **TT-1** — the only mechanism that changes the per-turn schema set |
| `kanban_schedule` (15th kanban tool) | not named | already queued: **DSR-D5** |
| `memory` | named | **MEM-1** ([skills-memory-and-search.md](./skills-memory-and-search.md)) — still absent in DA |
| `skill_manage` | named as open | **landed** in `2d8b439` (`da:packages/host-tools/src/skill-manage-tool.ts`) |
| `context_engine`, `bot_room` | not named | reject — a plugin-populated toolset and an empty placeholder, no tools of their own (`toolsets.py:126,130`) |
| `coding` posture, `onboarding` toolset | not named | reject — posture switching and first-run cards presuppose HA's platform matrix |
| `web_fetch` | named | **wrong at this pin**: no such tool, no module, no doc row; `web_extract` is the fetch |
| `honcho_*`, `ha_*`, `yb_*` | `yb_*` named | `honcho_*`/`ha_*` are plugin-provided now (`tools-reference.md:116-120`); `yb_*` has no module, toolset entry or doc row at this pin |
| `manage_catalog`, `browser_vault` | named | now deferred by default (`hermes_cli/config_defaults.py:2000-2007`) |
| `cronjob_manage`, `desktop_project`, the 11 `desktop_ui` tools, `manage_connections` | named | already queued (DSR-D2, B15/D8) / reject (desktop, hosted gateway) |
| `computer_use`, `browser_*`, `vision_analyze`, `image_generate`, `video_*`, `text_to_speech`, `x_search` | named | reject — display, egress, provider keys, or a second exec path |
| `discord`, `discord_admin`, `feishu_*`, `setup_beat` | named | reject — gateway adapters DA does not have |
| `patch` V4A multi-file mode | named | supporting DSH candidate 2, not new work here |
| `read_tool_output`, `present` | not named | DA-only; HA re-reads the spill file instead |

**Our state:** DA's surface is 37 classified names and no bundles, so every row above is parity, landed,
queued, or rejected. What DA lacks for these families has three causes — no plugin/MCP loader (DSR-D1), no
gateway, no second client — and none of them is a tool the host could simply add.

## 13. Candidates

1. **TT-3 · A per-round aggregate result budget.** **Adopt.** Bound the sum of one round's results, not only each
   result, and spill the largest first with a marker naming the artifact. *Evidence:* `enforce_turn_budget` after
   a batch (`agent/tool_executor.py:1211-1225`), the 200,000-char aggregate (`tools/budget_config.py:14`),
   largest-first spill (`tools/tool_result_storage.py:488-519`). *Lands:* the host's tool round where a round's
   results are committed, plus the `toolResults` section (`da:packages/contracts/src/settings.ts:314-318`) — **not**
   a per-tool wrap: Pi's `ToolExecutionApi` exposes `taskId`, `conversationId` and `callId` and no round id
   (`@earendil-works/pi-durable/dist/harness/types.d.ts:188-230`), which answers pass 1's open question. M /
   medium risk (the seam has to see the round; the bound must run after the per-result one).
2. **TT-1 · Deferred tool loading: a searchable catalog instead of a fixed schema set.** **Decide.** Three bridge
   tools, a tiered listing, BM25 retrieval, and a dispatch that unwraps to the real tool so every gate still
   fires. *Evidence:* `tools/tool_search.py:204-221,344-379`; scoping `model_tools.py:739-770`; caps
   `tool_search.py:34-39`; cost `features/tool-search.md:252-281`. *Lands:* `da:packages/host-tools` (three
   registrations plus a catalog built from the composed surface), the open-time surface in
   `da:apps/backend/src/open/`, and a `settings.tools` section. *Difference:* the per-turn schema cost stops
   scaling with the installed set. M / needs a decision: with 36 installed names and no MCP there is nothing to
   defer, so the question is whether this ships as DSR-D1's companion or waits for it.
3. **TT-5 · Unattended runs must resolve, not park.** **Adopt.** Every approval path gets a mode for a run with
   nobody to answer; the default is deny with the reason stated. *Evidence:* `_unattended_contexts` and
   `_unattended_deny` (`tools/approval.py:712-730,775-798`), "never a pending approval nobody can answer"
   (`:906,1119`, reached from `:1303-1308`), and DA's child refusal
   (`da:packages/host-tools/src/permission-gate.ts:86-90`). *Lands:* `approval-sequence.ts` and the
   `da.permission` document. *Difference:* it is
   DSR-D2's precondition — a scheduled run under `ask` otherwise parks forever. S / low — **do not ship
   scheduling without it**.
4. **TT-4 · The shadowing rule, written down before MCP lands.** **Decide.** A same-name tool from a different
   owner is a hard error unless the registrar owns it or holds an explicit opt-in; same-owner re-registration is
   the only silent replace. *Evidence:* `tools/registry.py:764-799`, and a plugin cannot deregister what it does
   not own (`:814`). *Lands:* `da:docs/reference/pi/pi-mcp.md` and whatever DSR-D1 installs. *Difference:* two
   servers offering `search` cannot silently swap implementations. XS now / S with MCP; reduced since pass 1
   because the one-factory guard already refuses a second install.
5. **TT-6 · Approval provenance and a session-scoped remember.** **Decide.** When a call runs unprompted because
   an earlier decision covers it, say which decision, in one sentence. *Evidence:* `pre_approved` +
   `preapproval_note` (`tools/approval_provenance.py:11-49`), one read of both stores so the label cannot disagree
   with the decision (`tools/approval.py:1311-1316`). *Lands:* the gate's result details and one row in
   `da:packages/host-session-view`. *Difference:* a run that skipped the prompt explains itself — today's `auto`
   has nothing to explain because there is no remembered grant. S for provenance / M for the remember half.
6. **TT-8 · One approval card per terminal batch.** **Decide.** A batch of terminal calls decided before any of
   them runs, with the floor still ahead of the decision. *Evidence:* `agent/terminal_approval_batch.py:1-7`,
   `consume_prepared_guard` after the floor (`tools/approval.py:1289-1290`). *Lands:* `approval-sequence.ts` and
   the queue-park path. *Difference:* under `ask`, six commands today are six parks; HA answers them in one pass
   without weakening the floor. M / medium — it must not let a prepared answer cross the floor or outlive the
   batch.
7. **TT-9 · A tighter cap on a failed result than on a successful one.** **Adopt.** A 2,048-character cap on the
   error text of a failed call, separate from the 24 KB body cap. *Evidence:* `tools/registry.py:51-81` (2,048
   to the model, 8,192 logged), and DA's only cap being the shared boundary
   (`da:packages/host-tools/src/bound-results.ts:138-221`). *Lands:* `da:packages/host-tools/src/bound-results.ts`
   (`isError` branch). *Difference:* a stack trace cannot
   cost 24 KB per retry. XS / low.
8. **TT-10 · Confinement, not a detector, is DA's answer to a destructive command.** **Diverge.** Keep
   `workspace-write` as the boundary and refuse to grow a 114-pattern catalog. *Evidence:* HA needs the catalog
   because `danger-full-access` and the host shell have no fence (`tools/approval_detection.py:416-695`); DA's
   sandbox is the stronger boundary for the same class (`da:packages/host-sandbox`). *Difference:* nothing to
   maintain and no false positives — but TT-2's floor exists precisely because the fence does not cover
   `danger-full-access`, so the two are complements, not substitutes.
9. **TT-11 · One cleaning boundary, and no switch to turn it off.** **Diverge.** DA keeps the strip-redact-bound
   order at one place and does not copy HA's per-producer calls or its `security.redact_secrets` switch.
   *Evidence:* HA's redaction is called by producers and can be disabled (`agent/redact.py:146`,
   `tools/code_execution_tool.py:521`); DA's runs on every result before the commit
   (`da:packages/host-tools/src/bound-results.ts:105-107`). *Difference:* a committed log that is the FTS source
   and the next request's source cannot depend on where a value was printed.

`TT-2` (command floor) and `TT-7` (result cleaning) are closed; they are not re-ranked here.

## Landed since pass 1

| Id | Was | Shipped | Contract it now honours |
| --- | --- | --- | --- |
| TT-2 | unconditional floor under `auto` | `f4c91b0` | five closed classes refused for `bash`/`powershell` before the gate, under every preset, as a typed `command_floor` result with a corrected alternative (`da:packages/host-tools/src/command-floor.ts:34-67,408-427`) |
| TT-7 | strip control and TAG characters | `f4c91b0` | `stripInvisibleText` on every result before the bound; ANSI first, then TAG chars (valid emoji tag sequences kept), then C0/C1, CR→LF (`da:packages/host-tools/src/result-text.ts:20-52`) |
| — (pass-1 candidate, retired) | CLASSIFY: seven hand lists | `f4c91b0` | one table, eight families, one verdict and reason per tool; the suite fails when a tool or a family is unclassified (`da:packages/host-tools/src/classification.ts:22-31,65-480`, `classification.test.ts:20-79`, `index.test.ts:1641-1664`) |

GW-1 is recorded in [gateway-connectors-and-cloud.md](./gateway-connectors-and-cloud.md); the same boundary
extension is cited here for the result path.

## Rejected

- Every backend beyond `local`: `ssh`/`modal`/`daytona`/`vercel_sandbox` put the filesystem of record somewhere
  else, and `docker` is covered by DA's `workspace-write`. The provider registry and `skip_container_guards` go
  with them: one backend, one classification.
- The 114-pattern dangerous-command catalog, HA's redaction rule set as written, and a switchable redaction
  policy: TT-10 and TT-11 record why DA diverges rather than copying them.
- `browser_*`, `computer_use`, every media tool, `x_search`, `manage_connections`, `manage_catalog`, the
  messaging-platform toolsets: see §11 and the delta table.
- Toolsets as a user-visible selection surface, `coding` posture, `onboarding`, `context_engine`, `bot_room`: DA
  has no platform matrix, and a posture or a first-run card presupposes one.
- `check_fn` and its cache, and Tool Search's per-server degradation tiers: nothing in DA is probed at request
  time, and the tiers only matter with hundreds of MCP tools.
- `patch`'s V4A dialect and a `codemode` program budget: DSH `tool-pipeline.md` candidates 2 and 3, whose numbers
  HA confirms (300 s, 50 nested calls, 50 KB stdout, 5 MB spill — `tools/code_execution_tool.py:48-53`).

## Open questions

- **TT-1**: does the bridge ship with DSR-D1, or is it worth having for the installed set first? HA's gate (any
  deferrable tool) means it does nothing here until something is deferrable.
- **TT-3**: which DA component owns "one round" — the backend's tool loop, or the session writer at commit? The
  bound must see the round's results before they are committed to be worth anything.
- **TT-5**: is DSR-D2's scheduled run a session that can be parked, or does it already resolve? If it already
  resolves, TT-5 shrinks to the wording and the mode.
- **TT-6**: may a remembered approval widen a durable permission, or is it session-only by rule?
- **TT-8**: does the queue-park model allow one card to cover several queued calls without moving the Stop
  contract?
- **§7**: is `danger-full-access` a mode DA keeps? If it is, TT-2's floor is mandatory (it now exists); if not,
  the sandbox answers and the floor is defence in depth.

## Where HA's docs and code disagree

1. `tools-runtime.md:93-94` says `check_fn` results are "cached per-call" and that a raise is "fail-safe"
   unavailable. The code caches across calls for 30 s, and a failure within 60 s of a success serves the last-good
   **True**, so the tool stays advertised (`tools/registry.py:258-267,413-421`).
2. `tools-runtime.md:114` says that with neither list, "include all known toolsets". The code excludes every
   toolset carrying `platforms` (`model_tools.py:344-349`, `toolsets.py:236`).
3. "Core tools are never deferred" (`model_tools.py:547`) is false at this pin: seven of `_HERMES_CORE_TOOLS` are
   in the shipped `defer` list, and `features/tool-search.md:19-25` names `todo` among the tools "loaded directly
   by default" when `todo_list` is one of the seven (`hermes_cli/config_defaults.py:2000-2007`).
4. `features/tool-search.md:93` gives tier 0 as "no deferred tools → everything eager, pass-through". With
   connectors granted and nothing deferrable, the code injects the bridge at tier 2 (`tool_search.py:353-357`).
5. `features/tool-search.md:34-42` prints a seven-name `defer` block as "replace the curated default"; the
   shipped default is 19 names (adds `browser_vault`, eleven desktop tools) — copying the block changes behaviour.
6. `reference/tools-reference.md:11` claims "~85 tools" and "14 kanban tools". A real discovery run here registers
   **68** tools from 42 modules, and the kanban family is 15 (`kanban_schedule`, `tools/kanban_tools.py:1300`).
7. `reference/toolsets-reference.md:59` calls `coding` a composite of thirteen named toolsets. The code resolves a
   flat 23-name list (`toolsets.py:60-62,176-181`) that also contains `process_manage` and `manage_connections`,
   neither of which the row names.

## Sources

| File | Ranges that matter |
| --- | --- |
| `tools/registry.py` | 51-81 error bound; 84-175 discovery + cache; 231-232 `ToolEntry`; 258-267 cache constants; 346-443 check cache + grace + core-drop; 464-485 invalidation and reader; 735-812 register/shadow; 814 deregister; 922-950 `get_definitions`; 1003-1031 dispatch; 1101-1112 `tool_error` |
| `model_tools.py` | 227-271 defs cache; 300-356 selection and subtraction; 367-476 rewriters; 477-506 snapshot; 522-563 assembly, Tool Search last; 724-772 bridge dispatch; 789-826 pre-dispatch guards; 846-891 execute + transform; 897-995 `handle_function_call` |
| `toolsets.py` | 11-36 core (41); 46-62 builders, `_CODING_TOOLS`; 70-233 table (57); 236 platforms; 266-320 get/bundle; 332-399 resolve and memo |
| `toolset_distributions.py` | 18-46 distributions; 67-93 sampling |
| `tools/tool_search.py`; `hermes_cli/config_defaults.py` | 34-85 caps/config; 130-163 deferrable; 204-221 activation + listing budget; 344-379 assemble; 2000-2007 shipped `defer` |
| `tools/approval.py` | 64-117 breaker; 712-798 unattended; 802-879 gate specs; 914-1010 human decision; 1161-1212 isolation + floors; 1246-1274 `request_tool_approval`; 1276-1323 all-guards order; 1345-1419 `execute_code` guard |
| `tools/approval_detection.py`; `approval_floors.py`; `approval_provenance.py` | 124-157 hardline (12), 416-695 patterns (114); 23-51 deny globs, 94-118 hardline result, 135-205 allowlist; 11-49 |
| `agent/terminal_approval_batch.py` | 1-7 purpose; 219-247 consume |
| `tools/arg_coercion.py`; `tools/ansi_strip.py`; `agent/redact.py` | 21-87 entry, 113-239 nested/scalars; 46-97 strip, tags, bidi; 1-5 rules, 37-47 vault registry, 146 switch |
| `tools/tool_search_catalog.py` | 1 BM25 catalog; 43-55 stemming; 118 scoring |
| `tools/kanban_tools.py`; `tools/file_tools.py` | 1300 `kanban_schedule`; 1194-1238, 1264-1286 V4A layer, 1414-1418 registration |
| `tools/budget_config.py`; `tools/tool_output_truncate.py`; `tools/tool_result_storage.py` | 10-20 pinned/defaults; 12-32 split; 488-519 turn budget |
| `agent/tool_executor.py`; `agent/tool_dispatch_helpers.py` | 1211-1225 `_finalize_tool_batch`; 30-65 lists, 183-209 admission |
| `tools/code_execution_tool.py`; `tools/terminal_tool.py` | 48-53 limits, 521 cleaning, 776-777 guard; 141 guard import |
| `reference/tools-reference.md`; `reference/toolsets-reference.md` | 11, 17-358; 53-87 |
| `user-guide/features/tool-search.md`; `features/tools.md`; `developer-guide/tools-runtime.md` | 19-56, 84-100, 250-281; 92-114; 43, 93-116 |
| `da:packages/host-tools/src/index.ts` | 95-111 order comment; 294-331 mode + derived sets; 417-495 seams; 568-579 child exclusions; 785-826 boundary, floor, splice |
| `da:packages/host-tools/src/classification.ts`; `command-floor.ts`; `result-text.ts` | 22-31, 65-503; 31-67, 313-427; 20-52 |
| `da:packages/host-tools/src/redact.ts`; `bound-results.ts` | 46-197; 105-131, 138-254 |
| `da:packages/host-tools/src/permission-gate.ts`; `permission.ts`; `sandbox-fence.ts` | 43-45, 70-108; 87, 114; 26, 40-67 |
| `da:packages/contracts/src/settings.ts`; `da:packages/host-terminal/src/backend.ts` | 314-318; 1-25, 47-48 |
| `da:packages/host-tools/src/index.test.ts`; `classification.test.ts` | 383, 407, 463, 1525, 1641-1664; 20-79 |
