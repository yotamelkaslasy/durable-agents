# settings — the settings feature's data seam

## Overview
The settings feature's shared state seam and the hub's section catalogue. `settings-provider.tsx` owns
the one host settings read and the one write per installed provider; `sections.ts` owns the
ordered cards the hub renders, and `controls.ts` owns the field record that maps every host setting
to the card that edits it.

## Interface
- `section-ids.ts:SETTINGS_SECTION_IDS` — dependency-free card IDs in hub order; `SettingsSectionId` is their union.
- `sections.ts:SETTINGS_SECTIONS` — the ordered card catalogue; each `SettingsSection` has `id`, `to`, `title`, `description` and `Artwork`.
- `controls.ts:SETTINGS_CONTROLS` — the field record: every declared `HostSettings` leaf (with `lsp.vtsls` expanded) mapped to a host-backed card ID, typed by `EveryField`.
- `controls.ts:pageFieldPaths` — one page's dotted leaf paths; `controls.ts:parseIntegerInRange` — the whole-number parser the pages share.
- `settings-provider.tsx:SettingsProvider` — one read per ready generation and one cached `SettingsView`; retained forms are hidden while runtime health is unavailable.
- `settings-provider.tsx:SettingsContext`, `SettingsContextValue`, `useSettings` (throws outside the provider) and `useSettingsView` (throws without a loaded view).
- Child: [./ui/README.md](./ui/README.md).

## Invariants
- One read and one cached view per provider: a page edits a draft then calls `save`, and only the provider replaces the cached view (`settings-provider.tsx` header comment).
- `save` is host-first: it awaits `writeSettings`, replaces the cache only with the host's full view, and rethrows a refusal with the host's own cause while the cache keeps the last accepted view (`settings-provider.tsx:SettingsProvider`).
- The provider owns the absent states: no open link stays `loading` (unless the client itself failed) and a refused read renders `unavailable` with a Retry control (`settings-provider.tsx:SettingsProvider`).
- The [architecture Settings wire / page row](../../../../../docs/architecture.md#where-new-behavior-goes) owns the setting-extension rule and the limits of the field-record gates.
- Appearance is the one provider-free section page; the hub also reads no settings (`apps/web/app/routes.ts` route-table comment).

## Side Effects
- The mounted provider calls `readSettings` when the link opens ready or its ready generation changes and `writeSettings` on each available `save`; `retry` resets to `loading` and re-runs the read (`settings-provider.tsx:retry`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`