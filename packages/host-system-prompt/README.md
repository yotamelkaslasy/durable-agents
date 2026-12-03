# @durable-agents/host-system-prompt

## Overview
Host-owned prompt contributions: one registry per host holding ordered sections, ordered dynamic runtime contexts and `{{variable}}` providers; one assembly per request; strict rendering; and the Pi carrier that shows the same text to the model. The registry keeps the upstream contract (named order slots, required/suppressed contexts, strict variables, complete prompt, assembly refresh) and drops the upstream composition this host has no consumer for (Cordis scopes, the assembly waterfall, tool-schema ownership). The package reads no settings. Its only entry is `./src/index.ts` (`./package.json:exports`), and the code contract is `./src/README.md`.

## Interface
- `createPromptRegistry()` — ordered sections and dynamic contexts, registered `{{variable}}` providers, `complete`, `suppressContexts()`, the central `getSectionOrder()`/`getContextOrder()` slots (the upstream bands), `assemble()` and the admission-time `refreshContext()` (`./src/index.ts:createPromptRegistry`). Duplicate names, invalid Pi-key names, non-finite orders, the reserved pi-durable key `instructions`, invalid variable names and multiple complete sections throw.
- `renderPrompt()`, `renderContextSections()`, `joinContextSections()`, `renderContextSnapshot()` — strict `{{variable}}` interpolation, empty blocks dropped, sections joined with exactly `\n\n` (`./src/index.ts:renderPrompt`).
- `createPromptExtension(registry)` — the Pi carrier: one untagged section per registered contribution in model-visible order, one assembly per Pi `PromptInput`. The section list is fixed when the extension is created (`./src/index.ts:createPromptExtension`).
- `createRequiredContextGuardExtension(port)` — the request-attempt fallback that appends the exact required user messages a resumed run's request is missing (`./src/index.ts:createRequiredContextGuardExtension`, `./src/index.ts:RequiredContextPort`).
- Types: `PromptRegistry`, `AssembleInput`, `AssembleModelRef`, `PromptSectionContribution`, `PromptContextContribution`, `PromptAssembly`, `AssembledSection`, `AssembledContext`, `PromptSectionOrderName`, `PromptContextOrderName`, `RequiredContextPort` (`./src/index.ts`).
- Extension points: the registry is the seam. `@durable-agents/host-tools` registers the tool-guidance sections and the permission/sandbox contexts; the app registers the identity/persona/plan/Web-GUI sections and the `model` variable and composes the one registry; `@durable-agents/host-session` registers the working-directory and Web-GUI contexts and assembles the runtime snapshot (`packages/host-tools/src/prompt-guidance.ts:registerToolGuidance`, `apps/backend/src/host-prompt.ts:registerHostPromptContent`, `packages/host-session/src/runtime-context.ts`).
- Subdirectories: [./src/README.md](./src/README.md) — the package's only code home and its one module.

## Invariants
- Config and settings: none; the package reads no settings, no environment and no filesystem.
- A section name is Pi-key-safe, unique and not `instructions`; a non-finite order is a registration error, and an unknown order name throws from `getSectionOrder`/`getContextOrder` (`./src/index.ts:createPromptRegistry`).
- Sections render in `(order, code-unit name)` order, never registration order; contexts join in ascending order and keep registration order on equal orders (`./src/index.ts:compareSections`).
- A single `complete` section becomes the sole section of the assembly; more than one active complete section makes assembly fail (`./src/index.ts:createPromptRegistry`).
- Interpolation is strict and one-pass: an unregistered or prototype variable name and a registered-but-undefined value throw, a lone `{{` without a later `}}` stays literal prose, and substituted values are never rescanned; `interpolate: false` keeps text literal (`./src/index.ts:interpolate`).
- `suppressContexts()` drops every optional context and keeps `required` ones; `refreshContext` re-evaluates the providers at admission and restores missing required contexts in registry order while keeping the accepted sections and variables (`./src/index.ts:createPromptRegistry`).
- The carrier's section list is fixed at creation time, so every registration must happen before `createPromptExtension` is called; a disposed contribution renders away and a throwing render keeps Pi's previously shown text (`./src/index.ts:createPromptExtension`).
- The package does not own the app's identity/persona content (`apps/backend/src/host-prompt.ts`), the workspace instruction discovery (`host-agent-instructions`), or the upstream Cordis composition it ports.

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/host-system-prompt test`
