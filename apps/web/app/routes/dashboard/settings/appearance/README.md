# appearance — the Appearance settings route

## Overview
`/dashboard/settings/appearance` route module. Unlike the host-backed sections it renders the page
directly: the theme and glass preferences are browser-local, so the page needs no `SettingsProvider`
and no host read (`index.tsx:AppearancePage`).

## Interface
- `index.tsx:AppearancePage` — default export; renders `<AppearanceSettingsPage />`.
- `apps/web/app/features/settings/ui/appearance-settings-page.tsx:AppearanceSettingsPage` — the palette and glass form.
- `apps/web/app/theme.ts:writeThemePreference` and `apps/web/app/theme.ts:writeGlassPreference` — the browser-local writers Save calls.

## Invariants
- The route reads no host settings: the hub and Appearance are the two sections outside the provider (`apps/web/app/routes.ts` route-table comment, `apps/web/app/routes/dashboard/settings/route.test.tsx`).
- The page stages both picks as a draft; Save is the only writer, and the header's back link writes nothing, so leaving discards the draft (`appearance-settings-page.tsx:AppearanceSettingsPage`).

## Side Effects
- Save writes the theme and glass preferences to `localStorage` through the theme store and notifies its subscribers (`apps/web/app/theme.ts:writeThemePreference`, `apps/web/app/theme.ts:writeGlassPreference`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
