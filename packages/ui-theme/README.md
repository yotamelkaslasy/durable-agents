# @durable-agents/ui-theme

## Overview

The Catppuccin token sheet, its source CSS, and the theme-attribute and preference helpers. It is the one owner of the `--da-*` tokens; the components that consume them live in `@durable-agents/ui-primitives`, and the store that persists theme selection lives in the app.

## Interface

- Package `@durable-agents/ui-theme` exports `.` -> `./src/index.ts` and `./index.css` -> `./src/index.css`; both are source paths, not a packed artifact — `package.json`, `vite.config.ts`.
- Symbols exported by `src/index.ts`: the token prefixes `DA_TOKEN_PREFIX` (`--da-`) and `DA_STATIC_TOKEN_PREFIX`; the theme ids `DA_THEME_MODES` and `DaThemeId`; the `data-da-*` attributes `DA_THEME_ATTRIBUTE`, `DA_DARK_THEME_ATTRIBUTE` and `DA_GLASS_ATTRIBUTE`; the storage keys `DA_THEME_STORAGE_KEY` (`da-theme`) and `DA_GLASS_STORAGE_KEY` (`da-glass`); the preference helpers `isDaThemeId`, `migrateThemePreference`, `themeMode`, `resolveThemeId`, `LEGACY_THEME_PREFERENCES`, `DA_THEME_IDS` and `DaThemePreference`; the appliers `applyThemeAttribute`, `applyThemeAttributes`, `applyGlassAttribute`, `ThemeAttributeHost` and `ThemeSelection`; and `LITERAL_COLOUR`.
- Stylesheet entry `src/index.css` imports `tokens`, `themes/catppuccin`, `glass`, `focus`, `motion` and `utilities` — `src/index.css`.
- Source contract: [src](./src/README.md).

## Invariants

- `--da-radius` is 0.75rem (12px); every step is derived from it, so the ladder moves with the base. A sheet reads the token that names the role; these are the resolved values at that base:

| token | px |
| --- | --- |
| `--da-radius-xs` | 4 |
| `--da-radius-sm` | 8 |
| `--da-radius-md` | 10 |
| `--da-radius-lg` | 12 |
| `--da-radius-xl` | 16 |
| `--da-radius-2xl` | 18 |
| `--da-radius-4xl` | 20 |
| `--da-radius-8xl` | 28 |
| `--da-radius-16xl` | 44 |
| `--da-radius-32xl` | 76 |
| `--da-radius-full` | 9999 (circles and pills) |
| `--da-radius-panel` | 32 (the composer card and its decision seat) |

- A sheet uses a token, never a literal: `src/radius-styles.test.ts` scans every source sheet, allows only zero, a drawing of at most 4px, a circle or a pill, rejects an unknown `--da-radius-*` name, and requires `corner-shape: round` beside every full-round radius.
- `--da-hairline` is `calc(1px / var(--da-dpr))` with `--da-dpr: 1` the sheet default; the app shell paints the real `devicePixelRatio` as `--da-dpr` on `<html>`. A consumer reads `var(--da-hairline)`, never a literal `0.5px`; the token sheet's own `0.5px` elevation strokes are the one exception — `src/hairline-styles.test.ts`.
- An accepted violation is recorded by file, selector and declaration in `src/radius-exceptions.json`; the ledger must stay exact in both directions.
- The phase-locked state-dot loader lives in `ui-primitives` and pins its animations to document time zero on mount and on every restart — `../ui-primitives/src/state-dot.tsx:syncSpinner`.
- Literal colours live only on `--da-static-*` declarations in the token sheet or the generated palette; every tier-1 constant except `--da-static-radius` has a semantic `--da-*` alias, the dark block declares only `--da-static-*` tokens and no aliases, and `color-scheme` is declared once per mode — `src/theme-contract.test.ts`.
- `motion.css` holds the one `prefers-reduced-motion` block, zeroing both duration families; no other sheet repeats it, and `glass.css` is rebind-only and renders zero blur under reduced transparency — `src/stylesheets.test.ts`, `src/glass.test.ts`.
- `src/z-ladder.test.ts` fixes the 16-rung stacking order in `tokens.css`: strictly ascending, with surface/overlay < popover < menu < tooltip < toast, edge below surface, float below menu.
- Names the `da-theme` and `da-glass` browser storage keys; the preference store in the app owns the read. No `settings.json`.
- Extension points: None.
- Not the components that consume the tokens (`ui-primitives`), and not the store that persists theme selection. A token change needs an explicit user decision (root `AGENTS.md`, standing rules).

## Side Effects

- Applying a theme attribute mutates the supplied `ThemeAttributeHost` through `setAttribute`/`removeAttribute`; light and false remove the attribute rather than writing a value — `src/index.ts:applyThemeAttribute`.
- Importing `./index.css` installs the global token declarations, flavor selectors, media queries and utility class on the document; the glass layer paints only under `html[data-da-glass]` — `src/index.css`, `src/glass.css`.
- The package performs no storage read or write itself; the app store owns persistence of the `da-theme` and `da-glass` keys — `src/index.ts:DA_THEME_STORAGE_KEY`.

## Verification

- Run: `pnpm --filter @durable-agents/ui-theme test`
