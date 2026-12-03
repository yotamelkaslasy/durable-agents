# Docs index

One line per surviving file under `docs/`. The doc that owns a subject stays the one home for it;
this file routes, it does not restate.

| File | Owns |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Documentation placement, writing rules, and budgets |
| [architecture.md](architecture.md) | Where new behavior goes: composition, owner table, dependency direction |
| [session-ui-react-performance.md](session-ui-react-performance.md) | Session UI render measurements: router, rail, trajectory, subagents; ranked fixes |
| [transcript-react-performance.md](transcript-react-performance.md) | Transcript render measurements: per-frame work, attribution and improvement options |
| [reference/README.md](reference/README.md) | Reference index |
| [reference/upgrades.md](reference/upgrades.md) | The procedure for bumping a pinned dependency, including the Chord v1→v2 playbook and the telemetry-store trap |
| [reference/dsh/README.md](reference/dsh/README.md) | deepseek-harness survey: source of record, verdict vocabulary and the candidate index |
| [reference/dsh/agent-loop-and-scopes.md](reference/dsh/agent-loop-and-scopes.md) | DSH agent loop, session log, turn boundaries, refusal and the query layer |
| [reference/dsh/persistence-and-storage.md](reference/dsh/persistence-and-storage.md) | DSH persistence seam, journal durability and format evolution, projections, titles, references and spill |
| [reference/dsh/model-and-context.md](reference/dsh/model-and-context.md) | DSH prompt prefix, streaming, token metering and compaction |
| [reference/dsh/tool-pipeline.md](reference/dsh/tool-pipeline.md) | DSH tool registry, guarded pipeline, PTC bounds, MCP and skills |
| [reference/dsh/execution-services.md](reference/dsh/execution-services.md) | DSH shell, subprocess, terminal, jobs and LSP contracts |
| [reference/dsh/policy-and-interaction.md](reference/dsh/policy-and-interaction.md) | DSH approvals, presets, questions, plan, goal, sandbox and schedule |
| [reference/dsh/delegation-and-workflow.md](reference/dsh/delegation-and-workflow.md) | DSH subagents, teams, workflows, deliverables and feedback |
| [reference/dsh/web-platform-and-wire.md](reference/dsh/web-platform-and-wire.md) | DSH web client assembly, Remote transport generations, baselines and gap repair |
| [reference/dsh/ui-transcript-parity.md](reference/dsh/ui-transcript-parity.md) | DSH transcript work-details parity: policy record, tool rows, grouping, scroll and registries |
| [reference/dsh/ui-design-system.md](reference/dsh/ui-design-system.md) | DSH tokens, primitives, slots, shell, settings and command surfaces, plus the open theme threads |
| [reference/hermes/README.md](reference/hermes/README.md) | Hermes Agent survey: source of record, citation rules, verdict vocabulary and the headline findings |
| [reference/hermes/agent-loop-and-context.md](reference/hermes/agent-loop-and-context.md) | HA turn loop, budgets, interrupts, tool round, prompt tiers, cache and the compaction ladder |
| [reference/hermes/persistence-and-session.md](reference/hermes/persistence-and-session.md) | HA session store, FTS5 search, lineage, titles, usage, repair, checkpoints and export |
| [reference/hermes/tools-and-toolsets.md](reference/hermes/tools-and-toolsets.md) | HA tool registry, toolsets, deferred loading, approval floor, result bounds and the catalog delta |
| [reference/hermes/skills-memory-and-search.md](reference/hermes/skills-memory-and-search.md) | HA skills format, authoring, curator, the two memory stores and cross-session recall |
| [reference/hermes/delegation-and-orchestration.md](reference/hermes/delegation-and-orchestration.md) | HA delegation, kanban board, goal judge, loops, cron and webhooks |
| [reference/hermes/gateway-connectors-and-cloud.md](reference/hermes/gateway-connectors-and-cloud.md) | HA gateway, routing, pairing, delivery, MCP, vault, ACP, API server and hosted surfaces |
| [reference/hermes/ui-desktop-and-web.md](reference/hermes/ui-desktop-and-web.md) | HA desktop tokens, shell, composer, transcript, widgets, palette and accessibility |
| [reference/hermes/plugins-and-extensibility.md](reference/hermes/plugins-and-extensibility.md) | HA plugin discovery, manifest, middleware, observer hooks, provider classes and scope tests |
| [reference/hermes/observability-and-evaluation.md](reference/hermes/observability-and-evaluation.md) | HA observer events, payload bounds, telemetry, trajectories, evals, logs and health |
| [reference/hermes/models-and-providers.md](reference/hermes/models-and-providers.md) | HA provider resolution, API modes, catalogs, switching, fallback and the auxiliary tier |
| [reference/hermes/packages-and-dependencies.md](reference/hermes/packages-and-dependencies.md) | HA pin policy, extras and lazy dependencies, `pm` verbs, the optional catalogs and Node workspaces |
| [reference/hermes/cli-and-operations.md](reference/hermes/cli-and-operations.md) | HA verb table, doctor and health, config layers, backup and restore, source switching and the log surface |
| [reference/hermes/ui-interactions-and-surfaces.md](reference/hermes/ui-interactions-and-surfaces.md) | HA palette, slash commands, keyboard map, attention, settings, session list, attachments, worktrees and first run |
| [reference/pi/README.md](reference/pi/README.md) | Pi 1.7.0 SDK reference: source of record and package pages (all five pins, Chord v2) |
| [reference/pi/building-agent-systems.md](reference/pi/building-agent-systems.md) | How the Pi packages compose into this product |
| [reference/pi/chord.md](reference/pi/chord.md) | Chord contracts, facets, hosts, references, documents, links, watches, WebSocket transport and telemetry store |
| [reference/pi/pi-ai.md](reference/pi/pi-ai.md) | Model API, provider/model routing, streaming, usage and auth |
| [reference/pi/pi-codemode.md](reference/pi/pi-codemode.md) | Sandboxed model-written JavaScript whose only capability is injected tools |
| [reference/pi/pi-durable.md](reference/pi/pi-durable.md) | Harness, conversations, entries, tasks, documents, storage commits, watches, extensions and tools |
| [reference/pi/pi-env.md](reference/pi/pi-env.md) | Remote execution environment over SSH |
| [reference/pi/pi-mcp.md](reference/pi/pi-mcp.md) | Model Context Protocol client |
| [reference/pi/pi-telemetry.md](reference/pi/pi-telemetry.md) | Span links, propagation, metrics, stored traces and typed schemas |
| [designs/README.md](designs/README.md) | Design tier rules: when a design is required, its header, statuses, review gate, artifacts, sitemap, and budget |
| [designs/SITEMAP.md](designs/SITEMAP.md) | Generated index of the design records |

Design records live under `designs/`; they are a separate tier and are not enumerated in this table.
The record was reset on 2026-11-15; earlier records are in git history.
