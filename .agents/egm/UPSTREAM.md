# Upstream

- Repository: https://github.com/google/elephant-goldfish-model.git
- Plugin version: 0.1.1
- Vendored: 2026-11-16
- Source: upstream 0997679a1cc3cfe09206160a85f9379f47101053 at 0997679a1cc3cfe09206160a85f9379f47101053
- Commit: 0997679a1cc3cfe09206160a85f9379f47101053
- Update: scripts/egm/update-bundle.sh [ref]

The runtime tree (skills, agents, resources, docs, assets, plugin.json, README.md, LICENSE) is
upstream text. ADAPTER.md is a durable-agents file; the update script leaves it alone and regenerates
this file. The ten definitions at `.agents/agents/egm-*/agent.md` are regenerated from the persona
frontmatter in the same run.
