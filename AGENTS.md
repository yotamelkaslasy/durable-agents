# AGENTS.md

This is the front door for repository work. Follow the linked owner for each subject; do not duplicate
its rules here.

## Standing rules

- One local user: no authentication, login, tenancy, or public exposure.
- The Node host owns `~/.durable-agents` (override `DURABLE_AGENTS_DATA_DIR`); the browser never opens
  it. First use creates `<Documents>/durable-agents/default-workspace` (override
  `DURABLE_AGENTS_DOCUMENTS_DIR` or `OpenHostOptions.documentsDirectory`).
- Never read `apps/backend/.env` or scan the environment for provider keys. Name a key only when asked.
- Pin `@earendil-works/pi-durable`, `chord`, `pi-ai`, `pi-codemode`, and `pi-telemetry` at `1.7.0` through
  the catalog in `pnpm-workspace.yaml`. Do not fork Pi or add `pi-agent-core` or `pi-coding-agent`.
- The browser transport is the localhost Chord WebSocket. Do not add SSE or an HTTP RPC.
- `apps/web` is the first and only client; do not add `apps/tui`.
- Do not add a runtime dependency or change `packages/ui-theme` tokens without an explicit user decision.
- Anything a model can see must be reconstructable from the committed session log
  ([publish at the commit](docs/architecture.md#publish-at-the-commit)).
- Registrations return disposers; tests dispose them and observe removal
  ([single owner](docs/architecture.md#single-owner)).
- Failures at host boundaries are typed, have stable codes, and name the file or field at fault.
- Trust TypeScript inside the process; validate real boundaries only: parser and config, model and tool
  JSON, durable and file, wire, and process.
- Do not add `as unknown` outside tests. Use the typed value or boundary validation.
- Misconfiguration fails loudly at open; never skip a missing referent silently.
- Closed unions end in `assertNever`; merge-extensible unions use a documented default.
- Match evidence to the change: run focused checks, then `pnpm verify` once before completion.
- After changing a port or seam's shape, grep the seam across the repo and run the owning suite before the commit.

## Where things live

| Subject | Owner |
| --- | --- |
| Install, run, operate, package layout | [README.md](README.md) |
| Where new behavior goes | [docs/architecture.md](docs/architecture.md) |
| Documentation index and writing rules | [docs/README.md](docs/README.md), [docs/AGENTS.md](docs/AGENTS.md) |
| Open work | [GitHub issues](https://github.com/yotamelkaslasy/durable-agents/issues) (open issues; closed `residual` is dormant, not fixed) |
| Pi SDK reference | [docs/reference/pi](docs/reference/pi/README.md) |
| Decisions and proposals; EGM briefs (not records) | [docs/designs](docs/designs/SITEMAP.md), [concepts/](concepts/README.md) (`EGM artifact directory: concepts`) |

## Work and decisions

- Repository [GitHub issues](https://github.com/yotamelkaslasy/durable-agents/issues) are the only backlog: open issues carry one status label (`ready`,
  `needs-decision`, `gated`); closed `residual` issues are dormant, not fixes. A non-trivial change
  starts as a design under [docs/designs/](docs/designs/README.md); the user's `/egm-review` gates
  `Status: approved`, and implementation starts after approval. A shipped decision becomes `implemented`;
  a reversal is a new design naming the old one, and the old one becomes `superseded`. Finished work closes its issue; ids are never reused.
- A change needs a design when it alters behavior, architecture, a contract shared across files or
  packages, process or tooling, a testing strategy, an on-disk, wire, or configuration format, or
  another decision a maintainer may reasonably revisit. It does not need one for a typo, a comment
  correction, or a pure rename with no behavior or contract change.
- `.agents/notes/` no longer exists; decisions recorded before its deletion are in git history.
- The design record was reset on 2026-11-15; records written before the reset, including the EGM
  governance and Hermes programme records, are in git history.
- The user is the sole decision-maker for product scope, new capabilities, dependencies, theme tokens,
  and deliberate deviations. Ask in small batches with options and a recommendation.
- Record an answer in the owning design. A reversal is a new design that cross-references the old one;
  never rewrite a decision record into its opposite.

## Toolchain

- Use `vp` for Vite+, Vitest, Oxlint, Oxfmt, Rolldown, and package management. Run project scripts with
  `vp run <name>`; use `vpx <file>` for TypeScript scripts.
- Run `vp install` after pulling changes. Run `vp check`, `vp run test`, and `vp run build` as needed;
  `pnpm verify` is the complete gate.
- Local Vite+ documentation is under `node_modules/vite-plus/docs`.

<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
