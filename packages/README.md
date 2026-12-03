# packages

## Overview

The private workspace packages — 33 of them — that both apps compose. Every package is TypeScript source with no build emit (`exports["."]` maps `types` and `default` to `./src/index.ts`), tests sit beside their units as `*.test.ts`, and the dependency direction is one-way: `apps/backend` imports host packages and the shared leaves, `apps/web` imports client and UI packages and the shared leaves, and no package imports either app. The shared leaves carry the vocabulary and helpers both sides use; everything else is split by process boundary, so a browser package never imports Chord's server side and a host package never imports a DOM module.

Each package's `README.md` is its contract (what it owns, its configuration, extension points, invariants and exclusions) and its `src/README.md` the module-level contract beneath it.

## Subdirectories & Boundaries

Shared leaves:

- [contracts](./contracts/README.md) — the wire names, Chord contracts, view/settings schemas and closed vocabularies both sides import; no behavior and no I/O.
- [shared](./shared/README.md) — the dependency-free `errorMessage` extractor shared by host and client code.

Host packages (`apps/backend` only, unless noted):

- [host-agent-definitions](./host-agent-definitions/README.md) — read-only discovery and lookup of `.agents/agents/<id>/agent.md` definitions.
- [host-agent-instructions](./host-agent-instructions/README.md) — the `AGENTS.md` chain: discovery, byte budget, dedupe, rendering and baseline identity.
- [host-file-references](./host-file-references/README.md) — path-only bounded `@` candidate search over one session's fixed workspace root.
- [host-gateway](./host-gateway/README.md) — the only server Chord importer; adapts the host's `GatewayHost` port onto the wire contracts.
- [host-goal](./host-goal/README.md) — the durable `da.goal` document, the `/goal` command, the auxiliary judge and the round driver.
- [host-interaction](./host-interaction/README.md) — the process-owned approval, question and plan-review wait broker.
- [host-jobs](./host-jobs/README.md) — the process-local job registry with its durable lifecycle facts and the model job tools.
- [host-lsp](./host-lsp/README.md) — the LSP provider seam plus the stdio language-server backend and its operational surface.
- [host-memory](./host-memory/README.md) — the bounded `MEMORY.md`/`USER.md` two-store memory with character caps and one batch write seam.
- [host-plan](./host-plan/README.md) — the durable `da.plan-mode` document and its derived policy; plan mode is guidance, not enforcement.
- [host-sandbox](./host-sandbox/README.md) — shell-confinement vocabulary, the bubblewrap/Seatbelt provider, the escalation ladder and diagnostics.
- [host-schedule](./host-schedule/README.md) — the seven timing kinds, one `da.schedule` document, one timer and committed prompt delivery.
- [host-session](./host-session/README.md) — session lifecycle, run supervision, the durable session documents, titles and session references.
- [host-session-view](./host-session-view/README.md) — pure projection of host facts into the wire `SessionView`, plus context-pressure and token measurement.
- [host-skills](./host-skills/README.md) — skill discovery and frontmatter, catalog/load rendering, the all-or-nothing write seam and the curator.
- [host-storage](./host-storage/README.md) — the pi-durable `Storage` over per-session JSONL/Zstd journals, the data-directory lock, inspection/salvage/repair and derived search.
- [host-subagent](./host-subagent/README.md) — the subagent manager, the `da.subagent` document and the delegation providers.
- [host-system-prompt](./host-system-prompt/README.md) — the host's one prompt registry, its strict renderer, the Pi carrier and the required-context guard.
- [host-terminal](./host-terminal/README.md) — the owner-scoped persistent-PTY session service seam and the local node-pty backend.
- [host-tools](./host-tools/README.md) — tool composition, the ordered policy wraps, the result boundary and the artifact store.
- [host-workspace](./host-workspace/README.md) — the durable workspace registry, the first-use default workspace, the execution jail and git/tree/browse reads.

Client packages (`apps/web` only):

- [client-chat](./client-chat/README.md) — the conversation surface UI, composer model and browser-local stores, and the `CHAT_TARGET`.
- [client-connection](./client-connection/README.md) — the browser's one Chord owner and the typed session/directory call wrappers.
- [client-conversation](./client-conversation/README.md) — the conversation-target Definition, keyed registry, provider and header tabs.
- [client-store](./client-store/README.md) — the client UI-store factory, the guarded localStorage seam and the dependency-light stores.
- [client-tools](./client-tools/README.md) — the tool-row models and React cards that render committed tool facts.
- [client-trajectory](./client-trajectory/README.md) — the trajectory page and the `TRAJECTORY_TARGET`.
- [client-transcript](./client-transcript/README.md) — the pure transcript derivation and the ledger/timeline render models.
- [client-ui-slots](./client-ui-slots/README.md) — the React-free typed slot registry for cross-package UI contributions.

UI packages:

- [ui-primitives](./ui-primitives/README.md) — the source React controls, data-display cards, the hand-authored icon set and the untrusted-Markdown renderer.
- [ui-theme](./ui-theme/README.md) — the Catppuccin token sheet, its layers and the theme-attribute/preference helpers; the only owner of the `--da-*` tokens.
