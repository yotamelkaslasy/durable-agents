# host-system-prompt source

## Overview
The host's one prompt registry, its strict renderer, the Pi carrier and the request-attempt fallback. `createPromptRegistry()` owns ordered sections, ordered dynamic runtime contexts, `{{variable}}` providers, suppression, the centrally allocated order slots and the assembly plus its admission-time context refresh; every text provider receives one `AssembleInput` per request (`index.ts:createPromptRegistry`). `createPromptExtension(registry)` exposes the same text to Pi as one untagged section per registered contribution, so the model text equals `renderPrompt`; `createRequiredContextGuardExtension(port)` appends the exact required user messages a resumed request is missing. The registry keeps the upstream contract and drops the Cordis scopes, the assembly waterfall and tool-schema ownership; the Pi carrier is a named adaptation, not a contract change.

## Interface
- `createPromptRegistry()` returns a `PromptRegistry` with `section`, `context`, `variable`, `suppressContexts`, `getSectionOrder`, `getContextOrder`, `assemble`, `refreshContext`.
- Registry inputs and outputs: `AssembleInput` (`sessionId`, `cwd?`, `toolNames?`, `model?`, `signal?`), `AssembleModelRef`, `PromptSectionContribution` (`name`, `order`, `text`, `interpolate?`, `complete?`), `PromptContextContribution` (`name`, `order`, `text`, `interpolate?`, `required?`), `PromptAssembly`, `AssembledSection`, `AssembledContext`.
- Renders: `renderPrompt` (interpolate, drop empty sections, join with `\n\n`), `renderContextSections` (named sections), `joinContextSections` (adds the exact supersession preamble, `""` when empty), `renderContextSnapshot`.
- Carriers: `createPromptExtension(registry)` (Pi extension `prompt-contributions`) and `createRequiredContextGuardExtension(port)` (Pi extension `required-context-guard`, `RequiredContextPort.requiredUserMessages`).
- Order vocabulary: `PromptSectionOrderName` (`HARNESS_IDENTITY` … `WEB_SURFACE`) and `PromptContextOrderName` (`AGENT_IDENTITY` … `WEB_SURFACE`) address the private `SECTION_ORDERS`/`CONTEXT_ORDERS` tables; the sequences are independent and adjacent slots are at least ten apart.
- Subdirectories: none; the package is this one module.

## Invariants
- Section order is `(order, code-unit name)` and never registration order; contexts join in ascending order only and keep registration order on equal orders (`index.ts:compareSections`, `index.ts:createPromptRegistry`).
- Registration throws on an invalid Pi-key section name, the reserved pi-durable key `instructions`, a non-finite order, a duplicate section or context name, an invalid variable name, or a duplicate variable (`index.ts:createPromptRegistry`).
- Assembly throws when more than one `complete` section is active; the single complete section becomes the sole section of the assembly (`index.ts:createPromptRegistry`).
- Interpolation is strict and one-pass: only complete `{{name}}` groups are resolved, an unregistered or prototype name throws, a registered but undefined value throws, a lone `{{` without a later `}}` stays literal prose, and substituted values are never rescanned; `interpolate: false` keeps text literal (`index.ts:interpolate`).
- `suppressContexts()` drops every optional context while `required` contexts remain; it is composable and disposable, and `refreshContext` re-evaluates the context providers at admission, restores missing required contexts in registry order, and keeps the accepted sections and variables (`index.ts:createPromptRegistry`).
- `getSectionOrder`/`getContextOrder` throw for an unknown name, so contributors never import a numeric literal (`index.ts:createPromptRegistry`).
- The Pi section list is fixed when `createPromptExtension` is created: a later registration never reaches the prompt, a disposed contribution renders away, a throwing render keeps Pi's previously shown text (Pi policy), and one assembly is computed per `PromptInput` object (`index.ts:createPromptExtension`).
- The guard filters empty required texts, injects only the messages the attempt is missing as transient user messages, and propagates a port failure (`index.ts:createRequiredContextGuardExtension`).
- Config and settings: none; the package reads no settings, no environment and no filesystem.

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/host-system-prompt test`
