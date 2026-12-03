# lsp — the Language server settings route

## Overview
`/dashboard/settings/lsp` route module. It is the one place that knows both the settings document and
the LSP wire surface: it builds the page's `LspSettingsClient` from `useClient()` and passes the
workspace rows, so the page stays transport-free and testable (`index.tsx:LspPage`).

## Interface
- `index.tsx:LspPage` — default export; memoizes `{ status: lspStatus, warm: lspWarm, restart: lspRestart, log: lspLog }` and renders `<SettingsProvider><LspSettingsPage client={client} workspaces={workspaces} /></SettingsProvider>`.
- `apps/web/app/features/settings/ui/lsp-settings-page.tsx:LspSettingsClient` — the four calls the page makes (status, warm, restart, log), with no server id.
- `apps/web/app/features/settings/ui/lsp-settings-page.tsx:LspSettingsPage` — status, warm-up, the one server form and log sections.
- `apps/web/app/features/settings/settings-provider.tsx:SettingsProvider` — the settings read and save.

## Invariants
- The page stays transport-free: the route is the only place that knows both surfaces (`index.tsx:LspPage` header comment).
- The client object is memoized on the four function identities from `useClient()` (`index.tsx:LspPage`).
- The page mounts only under `SettingsProvider`: `useSettingsView` throws outside it (`apps/web/app/features/settings/settings-provider.tsx:useSettingsView`).

## Side Effects
- Mounting reads the one `settings.lsp.vtsls` object through the provider and the process status through `client.status`; the page's controls call `warm`, `restart` and `log` over the Chord link with no server id (`lsp-settings-page.tsx:LspSettingsPage`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`