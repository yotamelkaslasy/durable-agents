# AGENTS.md — documentation

Keep one owner per fact. Put a fact in the tier that owns it and link to it elsewhere. Root
[AGENTS.md](../AGENTS.md) carries repository-wide standing orders.

## Tiers

| Tier | Owns |
| --- | --- |
| [architecture.md](architecture.md) | Where new behavior goes and the current ownership boundaries |
| [GitHub issues](https://github.com/yotamelkaslasy/durable-agents/issues) | The only list of unfinished work (open issues; closed `residual` is dormant, not fixed) |
| [README.md](README.md) | The index of surviving documentation files |
| [reference/](reference/README.md) | The reference index: the pinned Pi SDK and the surveyed upstream harness |
| [Package README](../packages/AGENTS.md) | A package's contract, extension points, and exclusions |
| [designs/](designs/README.md) | Decisions and proposals (the design record) and the design tier rules |
| `.agents/skills/` | Reusable workflows and decision standards |

## Writing rules

- State the current fact. Keep history in git and the owning design.
- Cite a claim only when its source can be re-read or the check re-run.
- Remove duplicate rules, status narration, hand-written inventories, and repeated rationale.
- Keep the index complete in both directions: every surviving doc is listed and every listed file exists.
- Prefer a short, concrete explanation over a paragraph wall or emphasis.

## Budgets

`verify-docs-index` enforces at most 45 files and 13,500 lines under `docs/` (excluding `designs/`),
500 lines per file, 100 lines in root `AGENTS.md`, and 40 lines in each subtree `AGENTS.md`.
`verify-designs` enforces the design tier: at most 200 files and 60,000 lines, 100 lines in
`designs/README.md`, 15 lines in an archived design, and a current generated sitemap.

## Gates

Run `pnpm run verify-md-links`, `pnpm run verify-docs-index`, and `pnpm run verify-designs` for
documentation changes; run `pnpm run update-design-sitemap` after editing a design header.
