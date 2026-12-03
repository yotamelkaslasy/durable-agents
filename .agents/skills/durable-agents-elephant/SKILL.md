---
name: durable-agents-elephant
description: "Use when a session needs durable-agents project context before acting: what the repository is, where its rules, current state, backlog, and design records live, and which artifact owns a subject. Triggers on: project context, architecture, backlog, design record, AGENTS.md, where does this live, get oriented."
---

# durable-agents project context

Read the owner for the fact you need; do not restate or duplicate it here.

- [AGENTS.md](../../../AGENTS.md): standing rules and the owner map.
- [docs/architecture.md](../../../docs/architecture.md): where new behavior goes and the ownership
  boundaries.
- Repository [GitHub issues](https://github.com/yotamelkaslasy/durable-agents/issues): the one list of unfinished work (open issues; closed `residual` = dormant limitation).
- [docs/designs/SITEMAP.md](../../../docs/designs/SITEMAP.md): the design record; open the design that
  owns the subject.
- [docs/README.md](../../../docs/README.md): the docs index and writing rules.
- [README.md](../../../README.md): the repository blueprint and the entry point of the contract
  hierarchy — [apps/](../../../apps/README.md), [packages/](../../../packages/README.md) and
  [scripts/](../../../scripts/README.md), then each package's `README.md`, then its `src/README.md`
  and nested directory contracts. Read it for "what owns this and what are its invariants".
- [docs/reference/pi/](../../../docs/reference/pi/README.md): the pinned Pi SDK reference.

A non-trivial change needs a design under `docs/designs/` and the user's `/egm-review` before
implementation starts. `.mnemon` is a session working store, never the project record.
