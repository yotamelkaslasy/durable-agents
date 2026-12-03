# Hermes Agent: skills, memory and cross-session recall

What HA makes of a skill, a memory entry and a past conversation: the format, the budget, the
model-facing surface, who may write it, what maintains it, and what survives a compaction. Citations
are repo-relative to the HA checkout at `109fd8161a` unless prefixed `da:`. **Since 2bd378ed1b:** the
authoring tool, the curator and the memory store were all reworked, so the pass-1 ranges are stale even
where the mechanism held.

## Headline

1. **MEM-1 is still open, and its contract got sharper.** HA renders two capped files as one prompt
   block, rebuilt from disk at every compaction boundary, written only through one batch-atomic
   operation list (`tools/memory_tool_store.py:576-647`, `agent/system_prompt.py:846-853`); DA has no
   memory tool, file or kind (`grep -rnE 'MEMORY\.md|USER\.md|host-memory' --include=*.ts packages apps`).
2. **SKL-6 — the second disclosure level is missing.** HA enumerates a skill's `linked_files` and reads
   one file inside the skill tree by name (`tools/skills_tool.py:456-467,700-703`); DA's `skill` tool
   takes a name and nothing else (`da:packages/host-tools/src/skill-tool.ts:22-26`), so a skill with
   `references/` is prose pointing at a directory the model must walk itself.
3. **SKL-5 — DA's lock is not honoured by DA's own curator.** HA skips pinned *and locked* skills
   (`agent/curator.py:232`); DA's pass reads only `pinned`
   (`da:packages/host-skills/src/usage.ts:191-198`), so a locked host-owned skill can be moved into
   `.archive/` while the lock still claims to protect it.

## 1. Discovery and root resolution

- **One ordering for every surface:** `project → local (~/.hermes/skills/) → skills.create_dir →
  external_dirs`, built once so the prompt index, `skills_list`, `skill_view`, slash commands, `-s`
  preload and cron cannot drift (`agent/skill_utils.py:413-425`).
- **The project root is the nearest ancestor holding `.git`**, and `$HOME` is not a project, so a
  dotfiles checkout cannot make every session repo-scoped (`agent/skill_utils.py:522-555`). Skills live
  in `<root>/.hermes/skills/` and `<root>/.agents/skills/` (`:517`).
- **A project's skills are inert until the repo is trusted:** an untrusted root yields a banner count
  and no rows, trust is `hermes skills trust` in `skills.trusted_project_dirs`, and a non-interactive
  surface inherits the decision by project identity (`agent/skill_utils.py:556-575`, `skills.md:478-519`).
- **Same name, two directories:** the higher tier wins and the shadowed copy is logged; two *different*
  skills sharing a name in one tier are listed under their relative paths and the bare name fails with
  `Ambiguous skill name 'X': use one of a/one, b/two … refusing to guess`; identical copies resolve to
  the shallowest (`tools/skills_tool.py:534-582`, `agent/skill_utils.py:433-464`).
- **Trust is re-checked on content:** every project skill is scanned before it enters the index and a
  `dangerous` verdict quarantines it — no row, no slash command, a refused by-name load
  (`agent/skill_utils.py:635-660`, `tools/skills_tool.py:576-581`); a symlinked `SKILL.md` outside every
  root loads with a warning, never an error (`:596-610`). Discovery is one level per root, and the catalog
  is cached per session behind a stat signature (directory mtimes *and* child names, the disabled set, the
  platform) with a 30 s TTL (`:36-91`, `:229-274`).

**Our state:** same grammar, three roots, no trust tier. `da:packages/host-skills/src/discovery.ts:33-53`
ranks `<cwd>/.agents/skills` (100), `~/.agents/skills` (200), `<dataDir>/skills` (300); `discoverSkills`
is one level, rank-first, name-sorted, and a candidate is `realpath`'d and dropped unless inside its root
(`:127-164`, `:248-268`). A missing root is confirmed empty; any other failure makes the observation
`complete: false`, never cached as authoritative (`da:packages/host-skills/src/registry.ts:101-125`).
Three differences: the project root is the literal session cwd, not the nearest `.git` ancestor; no trust
gate exists, because no per-repo tier sits above the workspace; and an unresolvable name returns
`undefined` rather than an ambiguity refusal (`da:packages/host-skills/src/registry.ts:129-160`).

## 2. Progressive disclosure, and the two catalog surfaces

Three levels: `skills_list()` (name + description, ~3k tokens), `skill_view(name)` (body),
`skill_view(name, path)` (one reference file) (`skills.md:172-183`).

| Surface | Content | Bound |
| --- | --- | --- |
| prompt index | `- name: description` under category headings, `[project]` prefix | description clipped to **60 chars** at a word boundary (`agent/skill_utils.py:846-866`) |
| `skills_list` | name, description, category | 64-char name, 1,024-char description (`tools/skills_tool_plugin.py:15-16`) |
| `skill_view` | body, tags, `related_skills`, `linked_files`, readiness | body re-read every call, never cached (`tools/skills_tool.py:613-713`) |

- The index is a `## Skills` block that orders the model to load, and a category outside the current
  coding context collapses to one `[names only]` line rather than being dropped
  (`agent/prompt_builder.py:1295-1366`). The clip is now also a **write-time budget**: a description
  this call changes must fit 60 chars or the write is refused, while an unchanged legacy description
  stays editable (`tools/skill_manager_tool.py:173-186`).
- A byte-identical repeat `skill_view` returns a short `status: unchanged` stub, cleared on compression
  and on a committed tool-result prune and off in the background-review fork
  (`tools/skills_tool_dedup.py:1-14`, `tools/skills_tool.py:758-786`); a successful view bumps
  `view_count` and `use_count`, because viewing is acting and the curator's stale clock reads
  `last_used_at` (`:772-780`). A skill installed mid-session is announced once on the next message; the
  index changes at the next compaction (`skills.md:184-192`).

**Our state:** the catalog is a committed durable record, not prompt text.
`da:packages/host-session/src/skill-catalog-context.ts:180` renders the model-invocable summaries plus
the direct-invocation sentence; the record is framed and bounded to 32 KiB with the closing tag
surviving truncation (`:39`, `:187-190`), and an incomplete observation never replaces the last complete
catalog (`:173-175`). The instruction paragraph (`da:packages/host-skills/src/render.ts:38-56`) is close
in substance but milder than HA's imperative. DA uses **one** 500-character cap for both surfaces and
enforces it at write (`da:packages/host-skills/src/definition.ts:98`,
`da:packages/host-skills/src/write.ts:290-311`), so a long description rides the catalog verbatim — SKL-2.
There is no repeat-view stub and no `linked_files`: `get()` re-reads and re-parses each call and refuses a
name that no longer matches (`da:packages/host-skills/src/registry.ts:129-160`).

## 3. SKILL.md: what is advertised against what is used

HA documents `name`, `description`, `version`, `author`, `license`, `platforms`,
`metadata.hermes.{tags, related_skills, requires_toolsets, requires_tools, fallback_for_*, config,
blueprint}`, `required_environment_variables`, `required_credential_files`, `deps`
(`creating-skills.md:44-84`). Across all 185 `SKILL.md` files
(`skills/` 44, `optional-skills/` 141): all 185 declare the six base fields; `tags` 180,
`related_skills` 122, `category` 56, `requires_toolsets` 10, `blueprint` 1, `required_environment_variables`
3, `required_credential_files` and `compatibility` 1 each. Description length: max 60, median 55, none
over 60.

`platforms` is nearly decorative — 147 declarations list all three OSes, 32 list `[linux, macos]`, 4 gate
to macOS — and only `requires_toolsets` drives conditional activation. What holds the corpus to that shape
is a test, not prose: `tests/skills/test_authoring_standards.py` requires the six base fields,
`name == directory`, a description ≤ 60 chars ending in a period and free of marketing words, resolvable
`related_skills`, no machine-local paths, ≤ 100,000 chars, and paste-safe shell snippets (`:81-153`).

Two body features carry real semantics: `${HERMES_SKILL_DIR}` and `${HERMES_SESSION_ID}` are substituted
at load time (`skills.template_vars: false` disables it, `creating-skills.md:284-301`), and inline
`` !`cmd` `` expansion is **off by default**, runs on the host without approval, caps at 4,000 characters
and is refused for community installs even when enabled (`:303-324`).

**Our state:** DA parses five fields — `name`, `description`, `whenToUse`,
`disable-model-invocation`, `user-invocable` — and rejects the legacy camelCase spellings by name
(`da:packages/host-skills/src/frontmatter.ts:48-72,112-132`); the name grammar is the same kebab-case
regex and the writer re-validates name, description and body
(`da:packages/host-skills/src/write.ts:274-320`). No `platforms`, conditional activation, requirements,
template substitution or inline shell: each is a platform that does not exist here or a host execution
path DA does not have. DA has no equivalent of the authoring-standard test — nothing checks that a
written description ends with a period or avoids marketing words.

## 4. Invocation

- **Every installed skill is a slash command**, leading skill tokens stack up to **five**
  (`_MAX_STACKED_SKILLS`), and parsing stops at the first token that is not an installed skill, so
  `/usr/bin` stays an argument (`agent/skill_commands.py:857-871`, `skills.md:88-104`).
- **Bundles** are YAML aliases at `~/.hermes/skill-bundles/<slug>.yaml` (`skills:` plus an optional
  `instruction:`): a missing member is skipped with a note, a bundle wins over a same-named skill, and
  invocation makes a fresh user message so the prompt cache is untouched (`skills.md:521-604`).
- **Plugin skills are namespaced** `plugin:skill`, absent from the index and `skills_list`, loadable only
  by explicit name (`guides/work-with-skills.md:124-138`). **Per-platform disable** is `skills.disabled`
  plus `skills.platform_disabled.<platform>`, and `hermes-agent` is an `ESSENTIAL_SKILL` that cannot be
  disabled (`agent/skill_utils.py:278-293`).
- **`/learn`** turns a directory, URL, PDF or the conversation so far into a skill through the ordinary
  agent turn and `skill_manage`, so the write gate applies (`skills.md:117-170`).

**Our state:** DA has the gesture, not the command table.
`da:packages/host-session/src/skill-invocation.ts:19-24` matches a whitespace-bounded `/name` anywhere in
the submitted text (no leading-token rule, no cap) and `appendSkillInvocations` commits one durable
`da.skill-invocation` entry per user-invocable skill **before** the `pi.user` entry (`:33-88`), with the
same `<skill_content>` block the tool returns. Differences that matter: no cap, no ambiguity refusal (an
unknown name stays prose), no bundle alias, no `/learn`, and no platform to disable against.

## 5. Authoring: `skill_manage` and its safety rules

One advertised call shape: an `operations` array whose items are per-action schemas with
`additionalProperties: false`, so a grammar-constrained backend cannot emit another action's text slot
(`tools/skill_manager_tool.py:869-941`). Actions: `create`, `patch` (targeted `old_string`/`new_string`,
preferred), `patch` with whole-file `content`, `write_file`, `remove_file`, `delete`. **Since
2bd378ed1b:** the batch gained `delete`-must-be-sole, the per-file clobber guard, the 60-char
description budget and the lint delta; `edit` became an unadvertised alias of a full rewrite.

| Rule | Contract | Evidence |
| --- | --- | --- |
| batch shape | ≤ 20 ops; `delete` must be the **sole** op; `create` for a name must precede that name's other ops; every required arg is checked before any sibling applies, with a "your text is in the wrong key" hint | `tools/skill_manager_batch.py:15-16,21-84,96-135,229-233` |
| clobber guard | a second destructive op on a file an earlier op touched is refused; patch chains are fine | `tools/skill_manager_batch.py:120-135` |
| rollback | every touched skill snapshotted, any failure restores all, a batch-created skill is removed, an adopted empty dir survives | `tools/skill_manager_batch.py:137-218` |
| size | SKILL.md ≤ 100,000 chars, a support file ≤ 1 MiB, name ≤ 64, description ≤ 1,024 | `tools/skill_manager_tool.py:108-113,187-194` |
| description budget | a description this write *changes* must fit the 60-char index or it is refused; an unchanged legacy value stays editable | `tools/skill_manager_tool.py:173-186` |
| path safety | support files only under `references/ templates/ scripts/ assets/`, relative, inside the skill dir, symlink refused | `tools/skill_manager_tool.py:367-395`, `tools/skills_tool.py:104-115` |
| lint | advisory findings on the write, **only the rules this write introduced** | `tools/skill_manager_tool.py:441-460`, `tools/skill_linter.py:83-194` |
| scan | opt-in `skills.guard_agent_created`; a dangerous verdict errors and the write is restored or unlinked | `tools/skill_manager_tool.py:41-66,407-430` |
| lock / pin / essential | locked refuses every mutation; pinned refuses `delete` only; `hermes-agent` is never deletable | `tools/skill_manager_guards.py:143-162,224-253` |
| write gate + ledger | `<subsystem>.write_approval: true` stages the whole batch under `~/.hermes/pending/skills/` — with the gate on, a skill write stages rather than prompting inline, being too large to review — and every mutation by any actor appends a JSONL entry with before/after blobs | `tools/write_approval.py:201-218`, `tools/skill_manager_tool.py:672-700,746-780` |
| background review | must have read the exact target this turn; may only delete a curator-owned skill, and only with `absorbed_into` | `tools/skill_manager_guards.py:164-221,254-286` |

The house style lives in the tool description, not a prompt section: "Write lessons, not logs:
imperative rule + why, no PR numbers/dates/incident narration, one rule per lesson, references/ named by
topic (extend before adding)" (`tools/skill_manager_tool.py:837-853`). The linter encodes the same
standard as 15 advisory rules — `incident-log-shape`, `references-sprawl` (> 60 files), `oversized-body`
(~24k chars), `missing-section`, `dangling-reference`, `shell-utility-reference`, `description-marketing`,
`author-caps` — and never blocks (`tools/skill_linter.py:83-194`).

**Our state:** landed in `2d8b439`. `da:packages/host-skills/src/write.ts` owns `applySkillOperations`:
one operations array of `create | patch | write_file | remove_file | delete`, validated before the first
write and rolled back as a whole, with a typed stable code per refusal (`:146-195`). A caller names a
skill, never a root: `create` lands in `<dataDir>/skills`, an edit follows the root discovery found the
skill in, `<cwd>/.agents/skills` is refused (`read_only_root`) unless the policy opts in per write, and
`delete` there is refused unconditionally (`:252-276`). `patch` re-reads at call time and refuses zero
matches (`patch_not_found`) or many (`patch_not_unique`, with the count). The tool
(`da:packages/host-tools/src/skill-manage-tool.ts:202-244`) installs only over a writable `Skills` seam,
is `mutating` (so `ask` parks the batch at the approval broker) and is child-excluded. Four things DA
lacks: the 60-char write-time budget (it enforces a 500-char catalog cap), the advisory linter, the content
scan and the ledger. `pinned` and `locked` are the curator's sidecar flags, and `locked` refuses
`patch`/`delete` (`da:packages/host-skills/src/write.ts:594-610`).

## 6. Lifecycle: the curator

A background maintenance pass for **agent-created** skills (`curator.md:9-13`), triggered by inactivity
rather than cron: on CLI start, gateway housekeeping and the `hermes serve` timer, it runs when
`interval_hours` (168) has passed **and** the agent has been idle `min_idle_hours` (2); the first
observation only seeds `last_run_at` and defers a full interval
(`agent/curator.py:31-35,160-179`, `curator.md:17-48`).

| Phase | Cost | Rule |
| --- | --- | --- |
| automatic transitions | none | unused 14 days → `stale`; unused 30 days → `.archive/` |
| LLM consolidation | opt-in (`curator.consolidate`), aux slot, 50–100 calls | keep / patch / merge into an umbrella / archive with `absorbed_into` |

Each protection answers a failure: pinned, locked and **any skill named in a cron job, including paused
and disabled jobs** skip auto-transitions (`agent/curator.py:209-262`, `:184-192`); `use_count == 0` is
absence of evidence, so a never-used skill is not archived before `stale_after_days` (`:250-256`); the
deterministic pass only archives, and a consolidation delete fails closed without `absorbed_into`
(`tools/skill_manager_guards.py:266-286`) and routes through the recoverable archive rather than `rmtree`
(`tools/skill_manager_tool.py:760-780`); archives are TTL-purged only by an explicit verb
(`curator.md:187-200`). "Agent-created" is a policy flag, not authorship: `created_by: agent` in
`.usage.json`, set only by the background review, with `hermes curator adopt` as the user's handover
(`tools/skill_usage.py:290-297,522-547`, `curator.md:202-236`).

**Our state:** the deterministic half landed in `2d8b439`. `da:packages/host-skills/src/usage.ts` keeps
`.usage.json` under the resolved data-directory skills root (`useCount`, `lastUsedAt`, `firstSeenAt`,
`pinned`, `locked`, `state`), written only by the `skill` tool's `recordSkillUse` (`:191-230`); a catalog
render, `/name` invocation and the preview read through `get()` and record nothing.
`da:packages/host-skills/src/curator.ts:125-200` runs one pass at host open (awaited before open returns;
a failure is reported, not fatal — `da:apps/backend/src/open/tools.ts:71-92`) and as `pnpm skills curator
[--dry-run]`: `active → stale` at 14 idle days, `→ archived` at 30, with the never-used grace floor and
pin skipping transitions. Only a host-owned skill is *moved*, into `<dataDir>/skills/.archive/`; a
user-root or project skill only flips its sidecar state and the files stay put, and `pnpm skills restore`
returns a moved copy. No cron rule (DA has no cron), no LLM consolidation, no ledger, no `created_by`
provenance, no archive TTL purge.

## 7. Memory: two stores behind one tool

| Store | File | Cap | Content |
| --- | --- | --- | --- |
| agent notes | `~/.hermes/memories/MEMORY.md` | 2,200 chars (~800 tokens) | environment, conventions, quirks, lessons |
| user profile | `~/.hermes/memories/USER.md` | 1,375 chars (~500 tokens) | identity, preferences, style |

Both are rendered as one block in the **volatile** prompt tier, after the skill index, carrying its own
budget in the header — `MEMORY (your personal notes) [67% — 1,474/2,200 chars]` — with entries joined by
`\n§\n` (`tools/memory_tool_store.py:23-26,669-676`, `agent/system_prompt.py:535-560,800`).
**Since 2bd378ed1b:** the snapshot is frozen only until the next prompt rebuild —
`invalidate_system_prompt` reloads both files at every compaction boundary, so a mid-session write does
reach the running prompt once compaction has happened, and the cache prefix is being invalidated there
anyway (`agent/system_prompt.py:846-853`).

**Budget arithmetic is the contract.** The limit is checked on the **final result of a batch**, never per
operation, so one call can free space and add together (`tools/memory_tool_store.py:576-647`). A lone
`add` that would overflow fails with the overage in characters, the live entry list and an instruction to
reissue one batch that frees at least that many (`:329-337`); any other batch failure deliberately does
**not** echo `current_entries` — the store is unchanged, and echoing it made every retry grow the context
it was invoked to shrink (`:339-348`). Three failed consolidation attempts in one turn make the result
terminal ("stop retrying memory calls … continue with your reply"), because a failed side effect must not
block the answer, and one success resets the count (`:206-221,654-667`). A file past its cap from an
external writer loads with a warning and is never truncated (`:223-257`); one entry larger than the whole
limit is **drift**, and a write that would rewrite or add is refused with a snapshot path because flushing
would discard free-form text (`:350-395,702-740`).

**Write semantics.** One top-level `target` per call (`memory` | `user`); actions `add`, `patch`, `remove`;
no `read` (the content is in the prompt) and no `replace`, which now errors pointing at `patch` in both
shapes (`tools/memory_tool.py:164-170,250-282`). `patch` replaces one span that must occur once in its
entry — a repeated span is refused with a count, a no-op is refused, the patched entry is re-scanned
before it is written — and a whole-entry rewrite returns the exact text it overwrote
(`tools/memory_tool_store.py:147-158,636-647`). An exact duplicate `add` is skipped, not failed; a batch
may not empty a previously non-empty store unless it is a single deliberate `remove` (`:600-614`). Entries
are scanned at write **and** at load, where the block substitutes a `[BLOCKED: …]` placeholder while the
live list keeps the raw text so the user can see and remove it (`:29-32,223-257`).

**Who writes.** The model, mostly on its own initiative (`memory.md:155-174`), plus a background review
every `nudge_interval` turns (default 10) (`agent/turn_context.py:816-828`,
`agent/agent_init.py:1160,1194`). `memory.write_approval: true` prompts inline in the interactive CLI
and stages everywhere else; an unattended review may only `add` — `patch`/`remove` are staged as proposals,
because the fork's own summary is never published back (`tools/memory_tool.py:179-220`,
`tools/write_approval.py:201-218`). Disabling one store narrows the advertised `target` enum and rewrites
the guidance; disabling both drops the tool (`tools/memory_tool.py:440-470`). **SOUL.md is not memory:**
it is identity, the first prompt slot, read only from `$HERMES_HOME/SOUL.md` with a fallback and a
warn-not-block scan because the file is the user's own (`agent/system_prompt.py:563-568`,
`guides/use-soul-with-hermes.md:42-74`, `features/personality.md:30-41`).

**Our state:** absent, and this is the clean one to prove. These return nothing:
`grep -rnE 'MEMORY\.md|USER\.md|host-memory' --include=*.ts packages apps` (0 hits) and
`ls packages | grep -i memor` (empty); `HostSettings` has fourteen sections and none is memory
(`da:packages/contracts/src/settings.ts:221-242`). There is no equivalent either: `AGENTS.md` carries
project instructions and the identity is a code constant in the prompt
(`da:apps/backend/src/host-prompt.ts:19`, `da:packages/host-system-prompt/src/index.ts:173-176`),
neither of which is a small mutable fact store. The injection form is constrained by a standing rule: a
model-visible input must be a committed entry or derive deterministically from durable state on every
attempt (`da:docs/architecture.md:302-307`). A DA memory block therefore has two legitimate shapes: a
committed `da.context`-style record like the skill catalog, or a deterministic render of a
settings-shaped durable document.

## 8. The memory-provider surface, and why it does not change MEM-1

`agent/memory_provider.py` defines a duck-typed ABC: required `name`, `is_available()` (no network),
`initialize()`, `get_tool_schemas()`, `handle_tool_call()`, `get_config_schema()`, `save_config()`, plus
a dozen optional hooks (`system_prompt_block`, `prefetch`/`queue_prefetch`/`recall_status`,
`sync_turn`, `on_turn_start`, `on_session_end`/`_switch`, `on_pre_compress`, `on_memory_write`,
`on_delegation`, `backup_paths`, `shutdown`, profile lifecycle)
(`agent/memory_provider.py:110-238`, `memory-provider-plugin.md:87-221`). One external provider is active
at a time; the built-in store is a sentinel (`agent/memory_provider.py:58-66`,
`memory-provider-plugin.md:613`). Failure isolation is the interesting part: prefetch is bounded at 8 s, a
background call past 30 s counts as stuck, admission closes after 4 stuck calls or 16 in flight, one probe
per 60 s goes through, and shutdown drains for 5 s (`agent/memory_manager.py:39-56`).

`on_pre_compress()` has an opt-in v2 checkpoint contract: a provider declaring
`pre_compress_checkpoint_api_version = 2` promises a durable checkpoint, and with
`compression.checkpoint_required: true` a raise **blocks the lossy rewrite** with
`BLOCKED_MISSING_PREREQUISITE` (`agent/conversation_compression.py:2859-2898`,
`memory-provider-plugin.md:249-306`). The gate binds every compaction authority: native compaction and the
proactive prune are suppressed at their call sites, post-turn micro-compaction is forced off at init, and
`codex_app_server` is refused at init (`agent/agent_init.py:1873-1885`,
`agent/conversation_compression_checkpoint.py:97-109`). No bundled provider implements v2, so arming the
gate without one blocks every compression — deliberately. `on_memory_write()` mirrors a successful
built-in write or batch back to the provider with the full `previous_content` for replace/remove
(`agent/memory_provider.py:226-240`).

**Our state:** absent. This surface is *additive over a built-in store* — it mirrors built-in writes and
presupposes them — so it does not substitute for MEM-1; building it first would mean inventing the store
inside a plugin. It contributes two things to the ranking: the checkpoint gate (MEM-2) is the only part
that must live in the compaction boundary, and it is opt-in with fail-closed semantics, not a default.

## 9. Cross-session recall

`session_search` is one tool with four shapes chosen by its arguments: discovery (`query`), scroll
(`session_id` + `around_message_id`), read (`session_id` alone) and browse (no args). Results are actual
stored messages — no summarisation (`tools/session_search_tool.py:1-7`).

| Bound | Value | Why |
| --- | --- | --- |
| discovery results | 3 default, 10 max | `detail: adaptive` fully hydrates the top result and returns only the anchor for the rest |
| FTS rows scanned | 300 | rank, dedupe by lineage, demote before slicing, so a buried interactive match survives |
| per-message read cap | 2,000 chars | one archived tool result returned verbatim took a request from ~50k to ~89k tokens |
| hidden sources | `kanban`, `subagent`, `tool` | not the user's history |
| demoted sources | `cron` | searchable but ranked below interactive sessions ("recall blindness") |

New at this pin: `sort`, `after`/`before` bounds, `exclude_session_ids` (capped at 20), `profile` for a
cross-profile read, and an exact-then-relaxed query pass (`tools/session_search_tool.py:22-43,660-740`).

**Our state:** DA has the index and the projection, not the tool. The FTS index and its query belong to
[persistence-and-session.md](./persistence-and-session.md) §4 (Search); this page owns the model-facing
surface. `da:packages/host-storage/src/session-search.ts` builds a process-local FTS5 table over the committed
log, rebuilt from journals, with a 16-token snippet, BM25 rank, a 4-level walk to 4,096 chars and an
exact-then-relaxed pass (`:24-46`, `:172-176`, `:246-300`). `da:packages/host-session/src/search.ts:15-16,44-60`
folds hits to one row per session, three matches a row, caps `limit` at 50: a host/UI read surface
(`searchSessions`), no model-facing tool. That half is candidate **SKL-8** (§10): cap the per-message
read at 2,000 chars, because a stored tool result is unbounded, and omit non-user sources.

## 10. Candidates

1. **MEM-1 — a bounded two-store memory tool.** `memory(target, operations[])` over
   `<dataDir>/memories/{MEMORY,USER}.md`: one hard cap each, batch-atomic against the final budget, an
   overflow naming the overage, a per-turn failure cap, duplicate skip, scanning on write and load, a
   drift refusal with a snapshot, a rendered usage percentage. *Evidence:* `tools/memory_tool.py:373-437`,
   `tools/memory_tool_store.py:147-158,188-196,329-337,576-647,669-676`. *Lands:* `da:packages/host-memory`
   (store only), a `memory` tool, a settings section, and one committed sourced context record rendering
   the **last committed injection**, never the file. *Difference:* a fact learned in one session is
   available in the next. L / risk: the injection form decides whether `da:docs/architecture.md:302-307`
   holds. **Decide** — what may the model remember about the user, and one store or two.

2. **SKL-6 — the second disclosure level.** Add `filePath` to the `skill` tool: enumerate the skill's
   support files (`linked_files`) and read one inside the skill directory, refusing an escaping path.
   *Evidence:* `tools/skills_tool.py:456-467,700-703,733-767`; DA
   `da:packages/host-tools/src/skill-tool.ts:22-26` and `da:packages/host-skills/src/render.ts:116-140`.
   *Lands:* `skill-tool.ts` plus one confined file read over the `Skills` seam. *Difference:* a skill with
   `references/` stops costing a listing and a guessed path. S / low. **Improve.** Unverified: `grep -rn
   'agents/skills' <pi-durable>/dist/harness` returned nothing; not exercised (`read`/`write`/`edit` are Pi's).

3. **SKL-5 — a locked skill must not be archived.** Make `nextSkillState` honour `locked` as it honours
   `pinned`, so the pass cannot move a locked host-owned skill out of the catalog. *Evidence:*
   `agent/curator.py:232`; `da:packages/host-skills/src/usage.ts:191-198`,
   `da:packages/host-skills/src/curator.ts:142-170`. *Lands:* one predicate over the flag the CLI writes.
   *Difference:* the lock's promise matches the pass. XS / low. **Improve.**

4. **SKL-2 — two description caps, and the index is the smaller one.** The catalog is routing metadata and
   gets 60 characters clipped at a word boundary; the tool listing keeps the long text (HA: 1,024). HA now
   also enforces the 60-char budget on any description a write changes and previews the clip. *Evidence:*
   `agent/skill_utils.py:846-866`, `tools/skill_manager_tool.py:173-186,432-439`,
   `tools/skills_tool_plugin.py:15-16`; DA's single cap `da:packages/host-skills/src/definition.ts:98`,
   `da:packages/host-skills/src/render.ts:22-26`. *Lands:* `render.ts`, `definition.ts`, `write.ts` — two
   constants and one validator. S / low. **Improve.**

5. **CUR-2 — report what the pass actually did.** A skill the curator may not move (user or project root)
   still gets `state: archived` in the sidecar, so `pnpm skills list` reports a loadable skill as archived.
   HA transitions only curator-managed records, with `adopt` and `prune_builtins` as opt-ins
   (`agent/curator.py:209-232`, `tools/skill_usage.py:290-297`, `curator.md:202-248`). *Evidence:*
   `da:packages/host-skills/src/curator.ts:154-186`, `da:packages/host-skills/src/usage.ts:191-198`.
   *Difference:* the report and the catalog agree. S / low. **Improve.**

6. **SKL-7 — an advisory linter with a delta.** Report only the rules a write introduced: incident-log
   shape, dangling `references/` links, a missing `## When to Use`, marketing words, a description not
   ending with a period. *Evidence:* `tools/skill_linter.py:83-194`, `tools/skill_manager_tool.py:441-460`;
   DA states the same style only in its tool description
   (`da:packages/host-tools/src/skill-manage-tool.ts:23-29`). *Lands:* a pure module plus the tool result.
   *Difference:* the standard DA asks for becomes checkable, with no second gate. S / low. **Adopt.**

7. **MEM-2 — a pre-compaction flush gate.** With `compression.checkpoint_required` on, require a checkpoint
   before any lossy rewrite; a failure blocks it with a stable code. *Evidence:*
   `memory-provider-plugin.md:249-306`, `agent/conversation_compression.py:2859-2898`,
   `agent/conversation_compression_checkpoint.py:97-109`. *Lands:* `da:packages/host-session` at the
   compaction boundary plus a `compaction` setting; COMPACT-1 owns that work. *Difference:* facts in a
   conversation about to be summarised are written down first. S–M / risk: it fails closed.
   **Decide** — once MEM-1 exists, does DA's compaction block or warn?

8. **SKL-3 — one review surface, not two.** HA grows a second inbox (`/memory pending`, `/skills pending`,
   `~/.hermes/pending/*`); DA already has an approval broker, and a staged write should be a decision with
   a diff, not a store with its own verbs. *Evidence:* `memory.md:329-362`, `skills.md:668-710`, unified in
   one gate module with per-subsystem config (`tools/write_approval.py:1-13,201-218`); DA's
   `permissionExtensions` in `da:packages/host-tools/src/index.ts`. *Difference:* one place a user looks for
   "something wants to change my state". **Diverge.**

9. **SKL-4 — a `/learn` authoring path.** A command that gathers sources with existing tools and authors a
   skill through `skill_manage`, in the house shape, distilling a large source into a lean `SKILL.md` plus
   one file per topic under `references/`. *Evidence:* `skills.md:117-170`. *Lands:* a command module in
   `host-session` plus prompt text. *Difference:* turning a document into a skill is one gesture. S / risk:
   none beyond SKL-1's write path. **Decide** — may a user command write files without asking?

10. **SOUL-1 — a single host-owned voice file.** One editable text file read by the identity slot with no
    wrapper, a warn-not-block scan because it is the user's own text, and an explicit contract that project
    facts belong in `AGENTS.md`. *Evidence:* `guides/use-soul-with-hermes.md:42-74`,
    `agent/system_prompt.py:563-568`; DA keeps it as a constant (`da:apps/backend/src/host-prompt.ts:19`).
    *Difference:* the voice stops being a code constant. S / risk: a second place identity is defined.
    **Decide** — does a single-user desktop app want a persona file separate from `AGENTS.md`?

11. **SKL-8 — a model-facing `session_search`.** One tool with four shapes over the FTS index DA builds,
    the per-message read capped at 2,000 chars and non-user sources omitted. *Evidence:*
    `tools/session_search_tool.py:1-7,21-43`; *lands* on `searchSessions` in `host-session`. S / low. **Adopt.**

## Landed since pass 1

| Id | Commit | Contract it now honours |
| --- | --- | --- |
| SKL-1 | `2d8b439` | `applySkillOperations`: one operations array over the three resolved roots, validated before the first byte, rolled back as a whole, a typed stable code per refusal, project root read-only, `locked` refuses patch and delete; the tool is `mutating`, child-excluded, installed only over a writable seam (`da:packages/host-skills/src/write.ts:26-40,146-195`, `da:packages/host-tools/src/skill-manage-tool.ts:202-244`) |
| CUR-1 | `2d8b439` | deterministic pass only: `.usage.json` sidecar, 14/30-day `active → stale → archived`, never-used grace floor, pin skips every transition, a move only inside the host-owned root, `restore` puts it back, one `skill` load is the only use signal (`da:packages/host-skills/src/usage.ts:191-230`, `da:packages/host-skills/src/curator.ts:125-200`, `da:apps/backend/src/skills-cli.ts:26-50`) |

Pass-1 candidates marked landed: **2** (SKL-1, CUR-1). SKL-2, SKL-3, SKL-4, MEM-1, MEM-2 and SOUL-1
carry their ids into this page; CUR-1's LLM half stays rejected.

## Rejected

- **Per-platform and conditional gating** (`platforms`, `requires_tools`, `fallback_for_*`): one local
  client, one platform; 147 of 185 skills declare all three OSes and only `requires_toolsets` is used.
- **Skill bundles** (`~/.hermes/skill-bundles/*.yaml`): DA's `/name` gesture already stacks an unbounded
  number of skills in one message; a bundle is a config file for a shorter alias.
- **The Skills Hub** and **blueprints**: a distribution surface (seven registries, taps, publish, trust
  levels) and a skill that is also a schedule, for one local user with a repo-local tree and no scheduler
  yet (DSR-D2 is the queued row).
- **`${HERMES_SKILL_DIR}`, inline `` !`cmd` ``, and skill-declared config or secrets**: a template
  language, a host execution path for model-visible text, and a per-skill `.env`; DA already publishes a
  `resourceBase` for relative paths, has one settings document and no remote backends.
- **The curator's LLM consolidation pass** (`absorbed_into` umbrellas, aux-model review): a second model
  rewriting the user's files; the deterministic transitions carry the value.
- **External memory providers** (Honcho, Hindsight, Mem0, OpenViking): network memory for one local user;
  the provider surface is additive over a built-in store and is not built before the store.
- **A mid-session skill-change note** (`skills.md:184-192`): HA needs it because its index is prompt text
  frozen for the cache; DA's catalog is a committed record re-composed on submit.
- **A terminal command-string guard for skill locks** (`tools/skill_lock.py:1-18`): HA's own docstring
  calls it "a policy check, not a sandbox". DA's `workspace-write` grants the workspace, the extra roots
  and temp, never the data directory, so the shell cannot write the host-owned root
  (`da:packages/host-sandbox/src/roots.ts:47-56`); it would matter only under `danger-full-access`.
- **`@file:` / `@folder:` / `@diff` / `@url:` references**: already shipped in DA
  (`da:packages/host-file-references`, `@session:` links); the mechanism is not a candidate.

## Open questions

- **MEM-1 injection form, count and consent.** A committed context record (DA's catalog pattern) or a
  deterministic render of a durable document? The first is visible in the transcript and survives
  compaction through the required-context guard; the second cannot drift from the file but is invisible to
  a log reader. And two stores, as HA's budget split assumes — may the model remember facts about the user
  without an explicit yes, given HA's answer is a per-write approval flag, not a per-fact one?
- **MEM-1 vs SKL-1 routing.** HA states the division in the tool description: memory holds only what
  applies to every session, task lessons belong in a skill (`tools/memory_tool.py:373-400`). If DA ships
  memory, that sentence has to exist in both descriptions or the two budgets compete.
- **CUR-1 clock.** DSR-D2's scheduler (already queued) or the host-open pass DA has? Borrowing the
  scheduler couples archival to a feature that does not exist yet; today's answer is "once per host open",
  which a long-running host never repeats.

## Where HA's docs and code disagree

- **Curator thresholds.** `curator.md:311` states `active → (30d) stale → (90d) archived`; the same page's
  config block (`:56-59`) and the code say 14 and 30 (`agent/curator.py:32`). The `:311` line is stale
  prose; take the code.
- **`official` as a trust level.** `skills.md:929-930` lists `builtin` and `official` as two trust levels;
  the resolver maps the `official` source to **`builtin`** (`tools/skills_guard.py:943-950`) and
  `INSTALL_POLICY` has no `official` row (`:30-37`), so `official` is a source id, not a policy.
- **The memory block is not frozen for the session.** `memory.md:57` says the injection "never changes
  mid-session"; `agent/system_prompt.py:846-853` reloads both files at every compaction-driven rebuild.
- **Duplicate add.** `memory.md:227-229` promises a "no duplicate added" message, but the advertised batch
  shape skips the entry and reports only `Applied N operation(s).`; the message survives on the legacy
  single-op path (`tools/memory_tool_store.py:405-407` vs `:525-528,610-614`).
- **"The agent can modify or delete any skill"** (`skills.md:11`): a pinned skill refuses `delete`, an
  essential skill (`hermes-agent`) always refuses it, and a lock refuses every mutation
  (`tools/skill_manager_guards.py:143-162,224-253`).

## Sources

| File | Ranges that matter |
| --- | --- |
| `website/docs/user-guide/features/skills.md` | 88-104 stacking; 117-170 `/learn`; 172-192 disclosure and mid-session change; 194-229 format; 335-365 tree; 406-466 external dirs; 467-519 trust and quarantine; 521-604 bundles; 606-710 authoring, lint, write gate; 925-934 trust levels |
| `website/docs/user-guide/features/curator.md` | 17-48 trigger and phases; 49-64 config; 95-125 CLI; 127-200 backups, ledger, TTL; 202-248 agent-created and adopt; 320-372 pin and lock |
| `website/docs/user-guide/features/memory.md` | 11-34 files and caps; 36-66 snapshot; 90-131 actions; 176-204 capacity; 227-233 dedupe and scan; 283-327 config; 329-362 write approval |
| `website/docs/developer-guide/{memory-provider-plugin,creating-skills}.md`, `guides/use-soul-with-hermes.md`, `features/personality.md` | ABC and hooks 87-221, spill 223-247, checkpoint 249-306, single provider 613; frontmatter 44-135, env and config 137-264, template vars and inline shell 284-324; SOUL load 42-74; slot #1 and the warn-not-block scan 30-41 |
| `agent/skill_utils.py`, `agent/prompt_builder.py`, `agent/skill_commands.py` | 278 `ESSENTIAL_SKILLS`; 281-293 disable; 413-425 tier order; 433-464 same-tier identity; 517-575 project root and trust; 635-660 quarantine; 846-866 clip; `## Skills` block 1295-1366; `_MAX_STACKED_SKILLS` 857-871 |
| `tools/skills_tool.py`, `tools/skills_tool_dedup.py`, `tools/skills_tool_plugin.py` | cache 36-91; path safety 104-115; catalog 229-274; `linked_files` 456-467; precedence and ambiguity 534-593; symlink 596-610; `skill_view` 613-713; schemas 718-767; bump and dedup 758-786; dedup module 1-56; caps 15-16 |
| `tools/skill_manager_tool.py`, `tools/skill_manager_batch.py`, `tools/skill_manager_guards.py` | tool 41-66, 108-113, 146-194, 367-430, 441-460, 672-700, 737-780, 783-853, 869-941; batch 15-218; guards 105-131, 143-162, 164-221, 224-286 |
| `tools/skill_linter.py`, `tools/skill_lock.py`, `tools/skill_usage.py`, `agent/curator.py`, `tools/memory_tool.py`, `tools/memory_tool_store.py` | 15 advisory rules 83-194; lock 1-18; states 35, curator-managed 290-297, record_created 522-547; curator 31-35, 160-192, 209-262; memory tool 44, 107-160, 164-170, 179-220, 250-282, 317-360, 373-437, 440-470; store 23-32, 129-158, 188-221, 223-257, 329-348, 350-395, 515-647, 649-700, 702-740 |
| `agent/system_prompt.py`, `agent/turn_context.py`, `agent/agent_init.py`, `tools/write_approval.py` | memory block 535-560, volatile order 796-810, rebuild reload 846-853; nudge 816-828; nudge intervals 1160,1194, micro-compaction off 1873-1885; one gate 1-13, 201-218 |
| `agent/memory_provider.py`, `agent/memory_manager.py`, `agent/conversation_compression*.py` | ABC 110-238; sentinels 58-66; bounds 39-56; pre-compress 2859-2898, codex refusal 4003-4016, init refusal 97-109 |
| `tools/session_search_tool.py` | shapes 1-7; hidden and demoted sources 21-32; caps 38-43; schema 664-740 |
| `da:packages/host-skills/src/*.ts` | roots 33-53; one level and confinement 127-268; catalog and body re-read 100-160; render 38-140; caps 98; frontmatter 48-132; write 26-40, 146-195, 252-320, 594-610; usage 191-230; curator 125-200 |
| `da:packages/host-tools/src/{skill-tool,skill-manage-tool}.ts`, `da:packages/host-session/src/{skill-invocation,skill-catalog-context,search}.ts` | name-only loader 31-88; authoring tool 23-29, 202-244; gesture 19-24 and commit 33-88; catalog bound 39 and compose 167-190; search limits 15-16, 44-60 |
| `da:packages/host-storage/src/session-search.ts`, `da:packages/host-sandbox/src/roots.ts`, `da:packages/contracts/src/settings.ts`, `da:docs/architecture.md`, `da:apps/backend/src/{open/tools.ts,skills-cli.ts}` | budgets 24-46, projection 172-176, passes 246-300; writable roots 47-56; fourteen sections 221-242; kinds 66 and model-visible rule 302-307; curator at open 71-92; CLI verbs 26-50 |
