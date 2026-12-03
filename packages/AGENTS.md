# AGENTS.md — packages

Repository-wide rules live in the [root file](../AGENTS.md). This file adds only package-specific
orders.

- **Package contract.** Every package has a `README.md` stating what it owns, its configuration,
  extension points, and exclusions.
- **Dependency direction.** Host packages do not import client packages or `apps/*`; client packages
  do not import host packages, `pi-durable`, Chord, or `apps/web`; no package imports `apps/*`. The
  full direction and named exceptions live in
  [architecture.md](../docs/architecture.md#dependency-direction).
- **Source exports.** `exports["."]` maps `types` and `default` to `./src/index.ts`. There is no
  `lib/` build or declaration emit.
- **Tests.** Keep behavior tests beside their unit as `*.test.ts`; do not add a per-package `tests/`
  directory. `vp run test` is the complete test gate; `vp test` covers only Vitest projects.
- **Naming.** Name the local role that exists: `Registry`, `Presenter`, `Runtime`, or `Controller`.
  Do not rename a file to match an external vocabulary.
- **Client work.** Follow the [react-conventions skill](../.agents/skills/react-conventions/SKILL.md);
  keep Router mechanics in the [react-router skill](../.agents/skills/react-router/SKILL.md).
