# @durable-agents/host-agent-definitions

## Overview
Declarative subagent definitions: discovery and lookup of `.agents/agents/<id>/agent.md`. The
package exposes one read-only filesystem provider over the session workspace and the user home. It
constructs no child, installs no tool and writes no definition.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no `lib/` build or
  declaration emit (`package.json`).
- Exported surface (`./src/index.ts`): `createFileSystemAgentDefinitions`, the `AgentDefinitions`
  seam (`snapshot`, `get`), `AgentDefinition`, `AgentDefinitionSummary`,
  `AgentDefinitionSnapshot`, `AgentDefinitionLookupOptions`, `AgentDefinitionSource`,
  `AgentDefinitionError`/`AgentDefinitionErrorCode`, `isAgentId`, and the constants
  `AGENT_DEFINITION_CONTENT_MAX_BYTES` (the 32 KiB body cap) and `AGENT_CWD_CACHE_LIMIT` (the
  128-cwd cache bound).
- `src/definition.ts`: the seam and public types, the kebab-case `isAgentId` grammar, the typed
  `AgentDefinitionError` (`AGENT_UNKNOWN` or `AGENT_INVALID_DEFINITION`) and the two named constants.
  `AgentDefinitionSummary` carries the optional `toolPolicy?: "orchestrator"`; the project-root rule
  that gates it is a dispatch decision, not a parse fault.
- `src/frontmatter.ts`: the delimiter split, YAML parse and field validation — required `id`
  (kebab-case) and `description`, optional `name` and `role`, optional `enabled` (default true),
  `connection-type` (only `internal` is loadable), `model` (a non-empty model id with no
  whitespace), `tool-policy` (absent, or exactly `orchestrator`), and independent strict booleans
  `omit-instructions` and `agent-instructions` (absent or false preserves the existing behavior); a
  malformed flag or tool policy identifies its field. The required, trimmed instruction body retains
  its 32 KiB cap; a malformed file is a reason, never an exception.
- `src/discovery.ts`: the two roots in rank order — `<cwd>/.agents/agents` (rank 100, project) and
  `<userAgentsHome>/.agents/agents` (rank 200, user, default `~/.agents`), the one-level
  `<root>/<id>/agent.md` scan, rank-first dedupe with the project winning a duplicate id, the
  stat-validated frontmatter cache (size and mtime), symlink confinement, and the incomplete
  observation flag; no watcher — every snapshot re-lists the roots.
- `src/registry.ts`: `createFileSystemAgentDefinitions({ userAgentsHome?, signal? })` — the one
  filesystem provider. `get(id, { cwd })` re-reads the winning file so an edit is visible on the
  next call; a disabled, non-internal or otherwise skipped definition answers `AGENT_UNKNOWN`.
  A candidate with a malformed composition flag or tool policy answers `AGENT_INVALID_DEFINITION`,
  naming its resolved file path and field. Discovery warns and skips the same malformed candidate.
- Extension point: the `AgentDefinitions` interface — `snapshot(lookup)` for a catalog read and
  `get(id, lookup)` for one complete definition. `openHost` constructs the one provider and hands
  it to `@durable-agents/host-tools`.
- Code home: [src/README.md](./src/README.md).

## Invariants
- No configuration: its runtime dependencies are `yaml` and `@durable-agents/shared`. The project
  root follows the caller's `cwd` on every lookup and the user root defaults to `~/.agents`; there is
  no data-directory root, no settings section and no `config.json` (`package.json`, `src/discovery.ts`).
- This package constructs no child and installs no tool; the `subagent` tool, the prompt composition
  and the read-only child tool policy live in `@durable-agents/host-tools`; child creation and the
  activation lifetime live in `@durable-agents/host-subagent` and `apps/backend/src/subagents.ts`.
- It does not run an external/stdio agent, read a `config.json`, expose a catalog section or a
  picker, and it does not support `subagent_fork`. It validates a declared `model` id's shape only:
  catalog membership and provider resolution belong to the host dispatch in
  `apps/backend/src/subagents.ts`.
- This package reports the opt-in flags and the declared tool policy but does not compose child
  context: absent or false `omit-instructions` inherits the host-injected instruction-file baseline;
  absent or false `agent-instructions` retains the existing definition-body prompt prefix. Neither
  flag is a permission preset or process isolation. `tool-policy: orchestrator` is carried as data;
  the dispatch decides that only a project-root definition may declare it and refuses a user-root
  declaration.
- Definitions are read-only in this package: it never writes a definition and owns no catalog
  context or tool (`src/index.ts`).

## Side Effects
- Reads the two discovery roots and definition files on every snapshot/get; creates and writes
  nothing (`src/discovery.ts`, `src/registry.ts`).
- Emits authoring-only warnings through `onWarning` (default `console.warn`), never model-visible
  text (`src/discovery.ts`).
- Keeps an in-process per-cwd frontmatter cache (FIFO, 128 cwds); full definitions are never cached
  (`src/registry.ts`).
- Aborts discovery promptly when the caller's `signal` aborts (`src/discovery.ts`).

## Verification
- Run: `vpx --test packages/host-agent-definitions/src/*.test.ts`
