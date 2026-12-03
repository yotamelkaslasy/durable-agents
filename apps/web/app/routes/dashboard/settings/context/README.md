# context — the Context settings route

## Overview
`/dashboard/settings/context` route module. It is a thin composition: `SettingsProvider` supplies the
host settings read and save, and the page renders the compaction, retention and prompt-cache form
(`index.tsx:ContextPage`).

## Interface
- `index.tsx:ContextPage` — default export; renders `<SettingsProvider><ContextSettingsPage /></SettingsProvider>`.
- `apps/web/app/features/settings/settings-provider.tsx:SettingsProvider` — the section's one read and one write.
- `apps/web/app/features/settings/ui/context-settings-page.tsx:ContextSettingsPage` — the page itself.

## Invariants
- The page mounts only under `SettingsProvider`: `useSettingsView` throws outside it (`apps/web/app/features/settings/settings-provider.tsx:useSettingsView`).
- This module owns no settings state and no transport call; the draft and Save live in the page (`context-settings-page.tsx:ContextSettingsPage`).
- The address and its route module are declared only in the app route table (`apps/web/app/routes.ts`).

## Side Effects
- Mounting runs the provider's one `readSettings` over the Chord link; Save issues `writeSettings` (`apps/web/app/features/settings/settings-provider.tsx:SettingsProvider`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
