# memory — the Memory settings route

## Overview
`/dashboard/settings/memory` route module. It is a thin composition: `SettingsProvider` supplies the
host settings read and save, and the page renders the memory switch and store-cap form
(`index.tsx:MemoryPage`).

## Interface
- `index.tsx:MemoryPage` — default export; renders `<SettingsProvider><MemorySettingsPage /></SettingsProvider>`.
- `apps/web/app/features/settings/settings-provider.tsx:SettingsProvider` — the section's one read and one write.
- `apps/web/app/features/settings/ui/memory-settings-page.tsx:MemorySettingsPage` — the page itself.

## Invariants
- The page mounts only under `SettingsProvider`: `useSettingsView` throws outside it (`apps/web/app/features/settings/settings-provider.tsx:useSettingsView`).
- This module owns no settings state and no transport call; the draft and Save live in the page (`memory-settings-page.tsx:MemorySettingsPage`).
- The address and its route module are declared only in the app route table (`apps/web/app/routes.ts`).

## Side Effects
- Mounting runs the provider's one `readSettings` over the Chord link; Save issues `writeSettings` (`apps/web/app/features/settings/settings-provider.tsx:SettingsProvider`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
