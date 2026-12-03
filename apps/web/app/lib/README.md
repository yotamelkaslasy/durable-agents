# lib — the app's shared helper imports

## Overview
Two one-line re-exports that give the app one import path for helpers whose implementation lives in a
shared package. Both files are a single `export { … } from …` statement, so the re-export cannot
drift from its owner; no logic lives here, and a behavior change belongs to the owning package.

## Interface
- `cn.ts` — re-exports `cn` from `@durable-agents/ui-primitives`; layout and component modules use it to join class names.
- `error-message.ts` — re-exports `errorMessage` from `@durable-agents/shared`; pages and features use it to state a caught failure's message.
- Consumers import these app paths, not the shared packages directly: `components/centered-spinner.tsx` imports `../lib/cn.ts`, and `features/settings/settings-provider.tsx` imports `../../lib/error-message.ts`.

## Invariants
- None

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/web test`