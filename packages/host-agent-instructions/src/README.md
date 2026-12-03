# Agent Instructions Source

## Overview
The upstream agent-instructions port: discovery of project and user-global `AGENTS.md` files,
content dedupe, rendering under one byte budget, durable change lists and baseline identity. It is
a pure host module — the `host-session` consumer owns durable-message state and admission — and
`index.ts` describes the exact compose → admit → reconcile flow.

## Interface
- `compileInstructions` (`loading.ts`): compile the current chain for one cwd without composing.
- `composeBaseline`, `createInstructionState`, `reconcileInstructions`, `visibleInstructionBaseline`,
  `visibleInstructionChanges`, `mergeInstructionChanges`, `parseInstructionChanges` (`state.ts`).
- `DEFAULT_INSTRUCTIONS_CONFIG`, `instructionsBudgetForWindow`, `instructionsConfigForWindow`,
  `baselineIdentity` (`config.ts`), all re-exported by `index.ts`.
- `AgentInstructionsConfig` fields: `maxBytes`, `maxSourceBytes`, `projectRootMarkers`,
  `instructionFileCandidates`, `localInstructionFileCandidates`; defaults are 65,536 bytes,
  1,048,576 bytes, `[".git"]`, `["AGENTS.md", "CLAUDE.md"]` and the two `.local` overlays
  (`config.ts:DEFAULT_INSTRUCTIONS_CONFIG`).
- Budget: 6% of the model window at four bytes per token, clamped to 20,000–500,000 bytes; an unknown
  window keeps the fallback and a disabled budget is never re-enabled
  (`config.ts:instructionsBudgetForWindow`, `instructionsConfigForWindow`).
- Types: `InstructionLoadInput` (`cwd`, `workspaceRoot`, `config`, `userGlobalRoots`, optional
  `signal`), `UserGlobalRoot`, `InstructionChange` (`action: "set" | "replace" | "remove"`,
  `scope`, `path`, optional `digest`), `InstructionSource`/`InstructionMessage`,
  `InstructionState`, `VisibleInstructionEntry`, `LoadedInstructionFile`, `RenderedInstructions`,
  `InstructionCompilation`, `InstructionComposeInput`, `InstructionReconcileInput` (`types.ts`).
- Internal modules: `discovery.ts` (candidate keys, probes, project-root walk, ancestor chain),
  `loading.ts` (resolved context, bounded reads, baseline load set), `render.ts` (framed renderer),
  `digest.ts` (exact and trimmed SHA-1), `errors.ts` (`InstructionsError`), `testing.ts`
  (test-only fixtures).
- Subdirectories: none — every module in this directory is a direct file.

## Invariants
- Discovery order: user-global roots first in model-precedence order, then the root-to-cwd ancestor
  chain; base candidates load before local overlays, and absolute-path duplicates keep the first
  occurrence (`discovery.ts:discoverInstructionCandidates`).
- A project candidate is resolved through `realpath` and must stay inside the workspace root; an
  escaping or missing candidate is confirmed absent, while any other probe failure is
  `unavailable` and rolls the whole candidate group back (`discovery.ts:probeCandidate`, `state.ts`).
- The project root is the first ancestor marker at or below the workspace clamp, falling back to
  the cwd; a cwd outside the workspace or a marker-probe failure throws before a run starts
  (`discovery.ts:findProjectRoot`, `loading.ts:resolveDiscoveryContext`).
- Dedupe is trimmed-content SHA-1 per candidate group only: groups never collapse together, and the
  earliest candidate in discovery order keeps the original bytes
  (`loading.ts:dedupeInstructionFilesByCandidateGroup`).
- Rendering owns the complete `<system-reminder>` frame and escapes a literal closing tag; one total
  byte budget drops whole broader files first, then truncates the most-specific file 70% head / 20%
  tail around one exact omission marker, then falls back to the compact notice
  (`render.ts:renderInstructionContext`).
- The durable surface is the truth: compose/reconcile rebuild the effective change map from visible
  entries plus the admitted-but-invisible pending tail, emit only genuinely new transitions, and
  keep no instruction prose in the process cache (`state.ts:composeInstructionMessage`).
- Budget-omitted changes stay pending for a later touch, and an uncommitted version makes the next
  pass retry instead of re-emitting a notice-only context (`state.ts:reconcileVisibleState`).
- `baselineIdentity` covers only `{projectRoot, markers, maxBytes, maxSourceBytes, candidate lists}`;
  the resolved workspace and user-global directories are deliberately excluded
  (`config.ts:baselineIdentity`).

## Side Effects
- Reads instruction files from disk under the per-file source cap; a file whose metadata or stream
  exceeds the cap is ignored without being rendered (`loading.ts:readBoundedCandidate`).
- Holds one process-only `InstructionState` per session (display paths, versions, digests, excluded
  scopes); writes no files and reads no settings or environment (`state.ts:createInstructionState`).
- Throws `InstructionsError` on the submit path for containment or marker failures
  (`errors.ts:InstructionsError`, `loading.ts:resolveDiscoveryContext`).

## Verification
- Run: `pnpm --filter @durable-agents/host-agent-instructions test`
