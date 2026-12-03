# Agent Definitions Source

## Overview
The filesystem implementation of the declarative agent-definitions capability: one-level discovery
over the session workspace and the user home, plus single-definition lookup. It is read-only, owns
no catalog context and installs no tool; one construction-scoped provider serves a host process
(`registry.ts:createFileSystemAgentDefinitions`).

## Interface
- `AgentDefinitions` (`definition.ts:AgentDefinitions`): `snapshot(options?)` returns an
  invocation-neutral `AgentDefinitionSnapshot`; `get(id, options?)` returns one `AgentDefinition`
  or throws `AgentDefinitionError` with code `AGENT_UNKNOWN` or `AGENT_INVALID_DEFINITION`.
- `AgentDefinitionSummary` carries `path`, `id`, `description`, optional `name`/`role`/`model`,
  optional `toolPolicy` (`orchestrator` only), opt-in `omitInstructions?: true` and
  `agentInstructions?: true`, and `source`; `AgentDefinition` adds `content`;
  `AgentDefinitionSnapshot` adds `complete`; lookup options carry optional `cwd` and `signal`
  (`definition.ts`).
- `isAgentId` accepts lowercase kebab-case only; `AGENT_DEFINITION_CONTENT_MAX_BYTES` is 32 KiB
  and `AGENT_CWD_CACHE_LIMIT` is 128 (`definition.ts`).
- `parseAgentFrontmatter` (`frontmatter.ts`) returns `{ok: true, value}` or `{ok: false, reason,
  field?}`; it validates the `---` delimiters, required `id`/`description`, optional `name`/`role`,
  `enabled` (default true), `connection-type`, optional `model` (a non-empty whitespace-free id),
  optional `tool-policy` (absent, or exactly `orchestrator`), independent strict booleans
  `omit-instructions` and `agent-instructions` (both absent or false by default), and the trimmed
  required body under the cap. `field` identifies a malformed flag or tool policy.
- `agentRoots`/`discoverAgents` (`discovery.ts`) build the ranked roots and return summaries with an
  observation `complete` flag; `createFileSystemAgentDefinitions({userAgentsHome?, signal?})`
  (`registry.ts`) is the provider factory re-exported by `index.ts`.
- Subdirectories: none — every module in this directory is a direct file.

## Invariants
- Rank order is project 100 (`<cwd>/.agents/agents`) then user 200 (`<userAgentsHome>/agents`,
  default `~/.agents`); the first candidate wins a duplicate id and winners sort by id
  (`discovery.ts:agentRoots`, `discovery.ts:discoverAgents`).
- A cwd-less lookup reads the user root only; each scan is exactly one level and only
  `<root>/<id>/agent.md` counts, as a directory or a symlink that resolves to one
  (`discovery.ts:agentRoots`, `discovery.ts:discoverRoot`).
- The directory name must equal the frontmatter id; a definition resolving outside its root, a
  malformed file, `enabled: false`, or a non-`internal` `connection-type` warns and is skipped, so
  one bad file never fails a turn (`discovery.ts:readSummary`, `frontmatter.ts`).
- There is no watcher: every `snapshot` re-lists the roots, and a cached parse is reused only while
  `{size, mtimeMs}` match (`discovery.ts`, `discovery.ts:CachedAgentFileFrontmatter`).
- An incomplete observation is returned with usable summaries but never cached as last-good;
  `get` resolves the id against the last complete catalog and then re-reads the file
  (`registry.ts:FileSystemAgentDefinitions`).
- Full definitions are never cached; an edit is visible on the next `get`. A file that no longer
  parses or no longer carries the id/enabled/internal state invalidates the catalog and answers
  `AGENT_UNKNOWN`, except a malformed composition flag or tool policy answers
  `AGENT_INVALID_DEFINITION` with the resolved candidate path and offending field. Before accepting
  a lower-priority duplicate, `get` re-reads skipped higher-priority candidates for that diagnostic
  (including after a user summary was cached); it never follows a symlink outside its root
  (`registry.ts`).
- A declared `model`, the declared `toolPolicy` and enabled opt-in flags are carried through cached
  metadata, summaries and fresh `get`; their shape is validated here. Model catalog membership, the
  project-root rule for `toolPolicy` and child instruction composition remain outside this package
  (`frontmatter.ts`, `discovery.ts`, `registry.ts`).
- Per-cwd state is FIFO-bounded at 128 cwds and one provider instance serves every spawn lookup;
  there is no module-level singleton (`registry.ts:FileSystemAgentDefinitions`).

## Side Effects
- Reads the filesystem with `readdir`, `realpath`, `stat` and `readFile`; creates and writes
  nothing (`discovery.ts`, `registry.ts`).
- Emits authoring-only warnings through `onWarning` (default `console.warn`), never model-visible
  text (`discovery.ts:DiscoverAgentsOptions`).
- Aborts discovery promptly when the caller's `signal` aborts (`discovery.ts:discoverAgents`).

## Verification
- Run: `vpx --test packages/host-agent-definitions/src/*.test.ts`
