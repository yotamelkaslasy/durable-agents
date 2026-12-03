# general — the General settings route

## Overview
`/dashboard/settings/general` route module. It is a thin composition: `SettingsProvider` supplies the
host settings read and save, and the page renders the defaults, provider-title, usage and work-details
form (`index.tsx:GeneralPage`).

## Interface
- `index.tsx:GeneralPage` — default export; renders `<SettingsProvider><GeneralSettingsPage /></SettingsProvider>`.
- `apps/web/app/features/settings/settings-provider.tsx:SettingsProvider` — the section's one read and one write.
- `apps/web/app/features/settings/ui/general-settings-page.tsx:GeneralSettingsPage` — the page itself.

## Invariants
- The page mounts only under `SettingsProvider`: `useSettingsView` throws outside it (`apps/web/app/features/settings/settings-provider.tsx:useSettingsView`).
- This module owns no settings state and no transport call; the draft, the model-catalog read and Save live in the page (`general-settings-page.tsx:GeneralSettingsPage`).
- The address and its route module are declared only in the app route table (`apps/web/app/routes.ts`).

## Side Effects
- Mounting runs the provider's one `readSettings` over the Chord link; Save issues `writeSettings` (`apps/web/app/features/settings/settings-provider.tsx:SettingsProvider`).
- The page also loads the model catalog on mount and writes the browser work-details store after a successful save (`general-settings-page.tsx:GeneralSettingsPage`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`