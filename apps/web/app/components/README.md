# components — app-level shared components

## Overview
The app's small shared components that are not part of the shell layout: a loading spinner, a
confirmation dialog, a redirect route helper, and the theme toggle. Routes and layout components
compose them; they depend on `ui-primitives`, `react-router`, the app's `lib` re-exports and the theme
store.

## Interface
- `centered-spinner.tsx:CenteredSpinner` — a centered `Spinner` inside a `role="status"`/`aria-live="polite"` frame.
- `confirmation-dialog.tsx:ConfirmationDialog` — controlled or uncontrolled `AlertDialog` with optional typed confirmation, extra fields and a pending state.
- `redirect-to.tsx:RedirectTo` — a route component that owns no screen and forwards to `to`.
- `theme-toggle.tsx:ThemeToggle` — Latte / Frappé / System segmented toolbar writing through the theme store.
- Child: [./layout/README.md](./layout/README.md).

## Invariants
- `RedirectTo` navigates with `replace`, so the forwarded address never enters the history and Back leaves the section (`redirect-to.tsx:RedirectTo`).
- `ConfirmationDialog` compares the typed confirmation case-insensitively and disables its action while pending, invalid or not yet typed; closing clears the typed value (`confirmation-dialog.tsx:ConfirmationDialog`).
- `ThemeToggle` writes `catppuccin-latte`, `catppuccin-frappe` or `system` through `writeThemePreference` and never edits the document attributes itself (`theme-toggle.tsx:ThemeToggle`, `apps/web/app/theme.ts:writeThemePreference`).

## Side Effects
- `RedirectTo` issues one client-side replace navigation in an effect (`redirect-to.tsx:RedirectTo`).
- `ThemeToggle` persists the pick to `localStorage` and notifies theme subscribers (`theme-toggle.tsx:ThemeToggle`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
