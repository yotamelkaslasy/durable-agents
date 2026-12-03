# @durable-agents/host-agent-instructions

## Overview
Workspace instruction discovery, byte budget, dedupe, change lists and baseline identity. It is the
upstream agent-instructions port: a pure host module that turns the `AGENTS.md` chain into one
model-visible message and the durable `da.context` change source. The `host-session` consumer owns
durable-message state and admission.

## Interface
- Package export map: `types` and `default` point at `./src/index.ts`; there is no build emit
  (`package.json`).
- Exported surface (`./src/index.ts`): `compileInstructions`, `composeBaseline`,
  `createInstructionState`, `mergeInstructionChanges`/`parseInstructionChanges`,
  `reconcileInstructions`, `visibleInstructionBaseline`/`visibleInstructionChanges`,
  `baselineIdentity`, `instructionsBudgetForWindow`, `instructionsConfigForWindow` and
  `DEFAULT_INSTRUCTIONS_CONFIG`.
- Configuration: `AgentInstructionsConfig` (`maxBytes`, `maxSourceBytes`,
  `projectRootMarkers`, `instructionFileCandidates`, `localInstructionFileCandidates`) with
  `DEFAULT_INSTRUCTIONS_CONFIG` — 65,536 / 1,048,576 bytes, `[".git"]`, `["AGENTS.md",
  "CLAUDE.md"]` and the two `.local` overlays. No `settings.json`, no environment and no runtime
  dependency (`package.json`, `src/config.ts`).
- Exported types: `AgentInstructionsConfig`, `InstructionChange`, `InstructionCompilation`,
  `InstructionComposeInput`, `InstructionFileVersion`, `InstructionLoadInput`,
  `InstructionMessage`, `InstructionReconcileInput`, `InstructionSource`, `InstructionState`,
  `InstructionVersionState`, `LoadedInstructionFile`, `RenderedInstructions`, `UserGlobalRoot`
  and `VisibleInstructionEntry` (`src/types.ts`).
- Extension point / consumer flow (`src/index.ts`): construct one `InstructionState` per session
  keyed by session id; before a submit call `composeBaseline({ input, visible, pending, state })`
  and admit a returned message as a durable user-role `da.context` write; after a successful
  read/write/edit call `reconcileInstructions({ input, visible, pending, touchedPaths, state })`,
  catching and reporting failures without failing the tool result; store `source` (plus
  producer/timestamp) in the entry data and pass active surface entries plus
  admitted-but-invisible pending sources as `visible`/`pending`.
- Code home: [src/README.md](./src/README.md).

## Invariants
- This package owns discovery, source reading, content dedupe, rendering under one byte budget,
  baseline identity and visible-state reconstruction; it does not admit a message or own durable
  state (`src/index.ts`).
- Durable-message state and admission live in `host-session`; the identity/persona prompt sections
  live in the app (`src/index.ts`).
- Instructions are on by default, and a non-positive/non-finite `maxBytes` or `maxSourceBytes`
  disables loading instead of being overridden by a model window (`src/config.ts`).
- Rendering is a pinned single-total-budget algorithm: whole broader files are dropped before the
  most-specific file is truncated under one frame, and the renderer owns the complete
  `<system-reminder>` frame (`src/render.ts`).
- The durable visible surface is the truth; the process cache stores display paths, versions and
  digests — never instruction prose (`src/state.ts`).
- A resumed baseline is reused only when `baselineIdentity` matches; a replacing baseline carries
  removal tombstones for scopes absent from the new chain (`src/state.ts`).
- Every discovery candidate is one internal scope key; model-visible text carries only display
  paths, and a candidate name is always one the configuration declares (`src/discovery.ts`).
- Project candidates stay inside the workspace root after `realpath`; an escaping candidate is
  treated as absent, while a cwd/workspace containment failure or a marker-probe failure throws on
  the submit path before a run starts (`src/loading.ts`, `src/discovery.ts`).

## Side Effects
- Reads instruction files from disk under the per-file source cap; writes no file and no durable
  entry (`src/loading.ts`).
- Holds a process-only per-session `InstructionState`; it is session-keyed by its owner and never
  persisted (`src/state.ts`).
- Throws `InstructionsError` on the submit path for discovery/containment failures
  (`src/errors.ts`).

## Verification
- Run: `pnpm --filter @durable-agents/host-agent-instructions test`
