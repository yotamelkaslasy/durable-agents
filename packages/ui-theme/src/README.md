# ui-theme/src

## Overview

The source of `@durable-agents/ui-theme`: one token sheet in two tiers, the generated Catppuccin Frappé/Latté palette, the glass, focus, motion and utility layers, and the TypeScript constants and appliers that publish the theme attributes. `index.css` is the single stylesheet entry point and `index.ts` the single module entry point; consumers read the alias tier and the helpers, never a literal colour.

## Interface

- `index.ts` exports the token prefixes `DA_TOKEN_PREFIX` (`--da-`) and `DA_STATIC_TOKEN_PREFIX` (`--da-static-`), the attributes `DA_THEME_ATTRIBUTE` (`data-da-theme`) and `DA_DARK_THEME_ATTRIBUTE` (`data-da-dark-theme`), and the glass attribute `DA_GLASS_ATTRIBUTE` (`data-da-glass`) — `index.ts:DA_TOKEN_PREFIX`.
- Theme ids and preferences: `DA_THEME_MODES` (Frappé dark, Latté light), `DA_THEME_IDS`, `DaThemeId`, `DaThemePreference`, `LEGACY_THEME_PREFERENCES`, `isDaThemeId`, `migrateThemePreference`, `themeMode`, `resolveThemeId` — `index.ts:DA_THEME_MODES`.
- Storage keys: `DA_THEME_STORAGE_KEY` (`da-theme`) and `DA_GLASS_STORAGE_KEY` (`da-glass`) — `index.ts:DA_THEME_STORAGE_KEY`.
- Attribute appliers: `applyThemeAttribute`, `applyThemeAttributes`, `applyGlassAttribute`, with `ThemeAttributeHost` and `ThemeSelection` — `index.ts:applyThemeAttributes`.
- Stylesheet entry `index.css` imports `tokens.css`, `themes/catppuccin.css`, `glass.css`, `focus.css`, `motion.css` and `utilities.css`; `tokens.css` keeps the unflavored `--da-static-*` base and mode-independent ladders, and `themes/catppuccin.css` redefines tier 1 per flavor — `index.css`, `themes/catppuccin.css`.
- No child directories with their own contract.

## Invariants

- Radius is a ladder over `--da-radius` (0.75rem via `--da-static-radius`): `xs` is the base minus 8px through `--da-radius-32xl` at the base plus 64px, plus `--da-radius-full: 9999px` and `--da-radius-panel: 2rem` — `tokens.css`.
- A sheet uses a radius token, never a literal: `radius-styles.test.ts` scans every source sheet, allows only zero, at most 4px drawings, a circle or a pill, rejects an unknown `--da-radius-*` name, and requires `corner-shape: round` beside every full-round radius — `radius-styles.test.ts`.
- An accepted radius violation is recorded by kind, file, selector and declaration in `radius-exceptions.json`; the ledger must match in both directions and currently holds `[]` — `radius-styles.test.ts`, `radius-exceptions.json`.
- Literal colours live only on `--da-static-*` declarations in `tokens.css` or the generated palette; every tier-1 constant except `--da-static-radius` has a semantic `--da-*` alias, the dark block declares only `--da-static-*` tokens and no aliases, and `color-scheme` is declared once per mode — `theme-contract.test.ts`.
- `focus.css`, `motion.css`, `index.css` and `utilities.css` consume aliases, not literal colours — `theme-contract.test.ts`, `stylesheets.test.ts`.
- `motion.css` holds the one `prefers-reduced-motion` block, zeroing both the transition and animation duration families; no other sheet repeats the query — `motion.css`, `stylesheets.test.ts`.
- `focus.css` declares one ring width and one `:focus-visible` outline; `html[data-input-modality='pointer']` suppresses only the ring colour, and never in read-write fields — `focus.css`, `stylesheets.test.ts`.
- `glass.css` is rebind-only: no literals or app class names, active only under `html[data-da-glass]`, with the reduced-transparency block emitting `backdrop-filter: none !important` and no blur declaration — `glass.css`, `glass.test.ts`.
- `z-ladder.test.ts` fixes the 16-rung order in `tokens.css`: strictly ascending, with surface/overlay < popover < menu < tooltip < toast, edge below surface, float below menu, and the tooltip positioner on `--da-z-tooltip`.
- The palette layer selects `html[data-da-theme='catppuccin-frappe'][data-da-dark-theme]` and `html[data-da-theme='catppuccin-latte']:not([data-da-dark-theme])`; without `data-da-theme` nothing there applies and `tokens.css` paints alone — `themes/catppuccin.css`.
- `applyThemeAttribute` sets `data-da-dark-theme` for dark and removes it otherwise; `applyThemeAttributes` also sets or removes `data-da-theme`; `applyGlassAttribute` sets `data-da-glass` for true and removes it for false — `index.ts:applyThemeAttributes`.
- `.daSrOnly` is the one global utility class, and nothing else may define it because `utilities.css` is not a CSS Module — `utilities.css`.
- A token change needs an explicit user decision (root `AGENTS.md`, standing rules).

## Side Effects

- Calling `applyThemeAttribute`, `applyThemeAttributes` or `applyGlassAttribute` mutates attributes on the supplied `ThemeAttributeHost`; light/false removes the attribute rather than writing a value — `index.ts:applyThemeAttribute`.
- Importing `index.css` installs the global `:root` declarations, the dark block, the flavor selectors, the media queries and the utility class on the document; `glass.css`, `focus.css` and `motion.css` take effect only through their global selectors — `index.css`.
- No browser storage or network access is performed: the `da-theme` and `da-glass` keys are named for the app preference store, which owns persistence — `index.ts:DA_THEME_STORAGE_KEY`.

## Verification

- Run: `pnpm --filter @durable-agents/ui-theme test`
