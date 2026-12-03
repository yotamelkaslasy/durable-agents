# Reference

Current SDK and dependency reference material for this repository.

| Document | Scope |
| --- | --- |
| [Pi 1.7.0 reference](pi/README.md) | Published SDK package facts and the current 1.7.0 delta; Chord remains v2, earlier material is history |
| [Upgrading a pinned dependency](upgrades.md) | The ordered procedure for a Pi bump, the lockfile checks, the Chord v1→v2 playbook and the telemetry-store trap |
| [deepseek-harness survey](dsh/README.md) | What the upstream harness does that this host does not, page by page, with an adopt/diverge/reject verdict per candidate |
| [Hermes Agent reference](hermes/README.md) | What the second surveyed upstream does, thirteen pages over two passes, with an adopt/improve/decide/diverge/reject verdict per candidate |

The three tiers answer different questions. The Pi pages record what a **pinned dependency** offers at a
known version; the DSH and Hermes pages record what a **foreign product** does at a surveyed revision, so
a later parity pass does not have to scout it again. Neither survey is a product spec: a candidate
becomes work only through [repository
issues](https://github.com/yotamelkaslasy/durable-agents/issues) and a decision in
[docs/designs](../designs/SITEMAP.md).

Pi 1.5.0 introduced `@earendil-works/pi-schema` as the schema and validation layer of Chord, pi-ai and
pi-durable; it remains current at 1.7.0. This repository does not depend on it directly: TypeBox stays the schema builder and
`jsonSchema()` from [`packages/contracts`](../../packages/contracts/src/json-schema.ts) is the one widening at
the boundary. The package reference pages record the current boundary.
