# settings — the settings hub and column

## Overview
`/dashboard/settings`: the hub index and the column layout around every section. The hub renders one
card per `SETTINGS_SECTIONS` row; `SettingsLayout` supplies the column and its `Outlet` only, so each
section decides for itself whether it needs the host settings read (`index.tsx:SettingsIndexPage`,
`route.tsx:SettingsLayout`).

## Interface
- `index.tsx:SettingsIndexPage` — default export; renders `<SettingsHub />`.
- `route.tsx:SettingsLayout` — default export; renders `<Outlet />` inside `styles.settingsColumn`.
- `apps/web/app/features/settings/ui/settings-hub.tsx:SettingsHub` — the card grid, in `SETTINGS_SECTIONS` order.
- Sections: [./agent-loop/README.md](./agent-loop/README.md), [./appearance/README.md](./appearance/README.md), [./context/README.md](./context/README.md), [./general/README.md](./general/README.md), [./lsp/README.md](./lsp/README.md), [./memory/README.md](./memory/README.md), [./references/README.md](./references/README.md), [./sandbox/README.md](./sandbox/README.md), [./shell/README.md](./shell/README.md), [./subagents/README.md](./subagents/README.md), [./terminal-jobs/README.md](./terminal-jobs/README.md).

## Invariants
- The layout holds no loader, provider or host read; the hub and Appearance render directly under it. Host-backed pages wrap themselves in `SettingsProvider` (`route.tsx:SettingsLayout`, `apps/web/app/routes.ts` route-table comment).
- The [architecture Settings wire / page row](../../../../../../docs/architecture.md#where-new-behavior-goes) owns the setting-extension rule and the limits of the field-record gates.

## Side Effects
- None

## Verification
- Run: `pnpm --filter @durable-agents/web test`
