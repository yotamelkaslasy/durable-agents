# DSH client design system and shell

How deepseek-harness (DSH) structures its tokens, primitives, slots, shell, settings and command surfaces, and
where this repository stands. Citations are repo-relative to the DSH checkout unless they name `da:`. Read
[README](./README.md) first; the transcript-specific visual rules are in
[ui-transcript-parity.md](./ui-transcript-parity.md).

The headline is that this scope is already ~80% ours: the token model, the column solver, keep-mounted tab
bodies, the clipped-path fade, hover-card grace and the one-file palette swap all exist here, most of them more
strictly. DSH's contribution is **enforcement**, not components — the remaining deltas are a radius scanner, a
couple of motion rules, and the context-menu family.

## 1. The token layer

Two tiers and one mode attribute. `--dsw-static-*` is the raw palette (330 declarations) declared on `body` and
restated for dark (`packages/client/ui-theme/src/styles/design-platform.css:4,90`); `--dsw-alias-*` (217) is
declared **again** in both modes, every line a pure `var(--dsw-static-*)` reference (`:176,300`). Aliases carry no
literals, so repainting tier 1 repaints every consumer and a theme only supplies statics. `--dsw-alias-*` is the
only prefix a feature may read (`docs/web-styling.md:18-19`), and a feature package may not define another global
theme (`:9`).

Radius is the only shared geometry scale — 4/8/12/16/20/28
(`packages/client/ui-theme/src/styles/base.css:18-23`) — mapped by component **role and designed height**, not by
content (`docs/ui-radius.md:30-38`: H20–28 → R8, H32–40 → R12, an independent card → R20, panel/composer → R28;
`:39` says a taller card stays a card). **There is no spacing scale** (zero `--dsw-space*` declarations across the
eight sheets); spacing is component-local. Typography is a role ladder of composite tokens
(`--dsw-font-markdown-h1 … -body`), each expanded into `-font-size`/`-line-height`/`-font-weight` variants
(`gradient-shadow-text.css:65-110`), and every step offsets by `--dsh-content-font-delta` so the 10–22 px content
setting moves the ladder rather than each rule.

Light/dark is **state**: `ThemeRuntime` publishes snapshots and the layout presenter writes `html{color-scheme}`,
`body[data-ds-dark-theme]`, three font-size variables and each font list as inline body variables, then measures
the rendered body background for the one `<meta name="theme-color">`
(`packages/client/ui-layout/src/client/theme-presenter.ts:4,16,75,78`). First paint is bought twice: head CSS sets
the canvas colour from the durable preference plus `prefers-color-scheme`, then a body script sets
`data-ds-dark-theme` and the font variables before the module script
(`packages/client/ui-theme/src/boot-theme.ts:19-55`).

**A palette swap is one file** because a palette is only a static block under a mode selector, and a registered
theme id may override same-named aliases only, folded into the active snapshot in registration order
(`packages/client/ui-theme/README.md:42-44`); the theme id never reaches the settings schema.

**Our state is stricter and should stay so.** `da:packages/ui-theme/src/tokens.css` holds the aliases and the
twelve unflavoured statics, and `da:packages/ui-theme/src/themes/catppuccin.css` is the only tier-1 owner (301
lines, one block per flavour). Do not adopt DSH's interleaving of both tiers in one 430-line sheet. First paint
also differs deliberately: we render the `<html>` theme attributes during SSR from a cookie mirror, so React is
the single writer and there is no boot script (`da:apps/web/app/theme.ts:13-19`); DSH needs head CSS plus a body
script because its shell is a host-rendered SPA.

## 2. The primitive set

Fifty-odd Cordis-free exports, styled only through `--dsw-*` (`packages/client/ui-primitives/src/index.ts:1-4`),
every label required with no language fallback (`README.md:134`), catalogued at `README.md:45-87`.

We already have: `Button`, `Switch`, `Input`, `InlineEditor`, `Menu`/`MenuItemButton`, `MenuSurface`, `MenuGroup`,
`Pill`, `Tag`, `PathLabel`, `StateDot`, `DisclosureRow`, `TextShimmer`, `Tooltip`, `Modal`, `JsonTree`, `JsonBlock`,
`MarkdownText`, `CodeBlock`, `TerminalBlock`, `DiffBlock`, `ReadBlock`, `UserTextRun`, `ReferenceChip`,
`FileTypeIcon`, `writeClipboard`, `useClipboardCopy`, `observeStickyMenuGroups`, `pointerModality`,
`focusWithoutRing`, `languageForPath`.

We lack, and only three of them matter:

| DSH export | Why it matters here |
| --- | --- |
| `Toast` (`README.md:71`) | owner-held `holdMs`, theme-owned background and label — Sonner is already the app's mounted, themed toast surface, so QW4's archive-undo toast needed no new primitive |
| `AnimatedRows` (`:61`) | keyed movement, 200 ms glide, 100 ms enter/exit, starts only after local pointer or keyboard input, honours reduced motion — the session rail's missing behaviour |
| `Checkbox` (labeled, `modalAutofocus`) | we have only `Switch`/`Toggle`; the first genuinely tri-state or list-multi-select surface will want it |
| `SegmentedTabs` | we have `SegmentedControl` only |
| `useRowDragPreview`, `HoverCard`/`usePointerGrace` | Base UI's `PreviewCard` already covers hover cards with `delay`/`closeDelay` and a hoverable popup (`da:packages/client-chat/src/ui/chat-workspace-hover-card.tsx:108`) |
| `RiskConfirmation`, `ConnectionIndicator` | `AlertDialog` plus the app-owned `connection-status.tsx` cover them |
| `SearchBlock`/`WebBlock`, `DetailDocument`, `QuotePreview`, `UserMessageBubble`, `CommandText`, `ZoomControls` | no `WebBlock` producer: `web_fetch` lands its Markdown in the generic tool row, so a dedicated card would be decoration |
| `SettingsForm`, `SettingsValueField`, `SettingsSecretField`, `SettingsFormModel` | our page-level save is the deliberate difference (§5) |

The part worth copying is not the inventory but one scope decision: the **agent-output card family**
(`TerminalBlock`/`ReadBlock`/`DiffBlock`/`SearchBlock`/`WebBlock`) lives in the primitive package under one
geometry model — `white-space: pre`, horizontal scroll, a head+tail slice behind a fold at `maxLines` (default 16)
— so every tool card folds identically. Ours are split between `da:packages/client-tools` and
`da:packages/client-chat`.

Primitives compose over Base UI here, not hand-written overlays (`da:packages/ui-primitives/src/dialog.tsx:1`,
`dropdown-menu.tsx:1`). DSH hand-writes `useModalLayer`/`closeTopModal`/`isBehindModal`/`useMenuSubmenu` to stay
dependency-free and to own a macOS backdrop rule we do not need. Copy their contracts, not their code.

## 3. Slots

Declaring a slot **is** the render authorization: `single`/`list`/`keyed`/`chain`/`hoc` plus Component Factories
and store seats (`packages/client/ui-slots/README.md:28`); an undeclared registration, a doubly declared child, or
a chain without `select` throws at load (`:48`). Layouts own and name explicit seats: `sidebar.brand.mark`/`.name`,
`sidebar.panellist`, `sidebar.settings`, root `main` keyed, `shell.bottom`, `shell.leading`
(`packages/client/ui-layout/README.md:30-42`). Settings declares four of its own: `settings.section`,
`settings.section.icon`, `settings.general.item`, `settings.plugins.tab`
(`packages/client/ui-settings/src/client/contract/slots.ts:57-100`).

**Our state:** three kinds, no factories, no store seats (`da:packages/client-ui-slots/src/registry.ts:6-8`).
With one consumer, `chain`/`hoc`/factories are infrastructure for a plugin market we do not have; our
declaration-implies-authorization rule and `order`-then-`id` sort (`:40,60-61`) already give the guarantees DSH
states.

## 4. The shell

One pure solver and a fixed concession order: sidebar 264–420 (default 280, a 56 px rail ≥768, a drawer <768,
auto-collapse <1024); right panel 45% on first open capped at 70%; then shrink the right panel to 300 px, then
report "no room" so its occupant closes itself, and only then compress the centre
(`packages/client/ui-layout/README.md:30`). Insufficient room closes deterministically and **never reopens on
widening** (`:65`).

The right column is one docking surface per session: a split tree of tabbed panes plus floating panes, `applyOp`
returning its own inverse, a `Sequencer` with one history entry per gesture, and `planSettle` keeping every docked
pane populated (`packages/client/ui-dockkit/README.md:34-37`). `DockLayout` keeps each tab in a stable DOM cell and
`keepMounted(tab)` retains visited bodies while `active` only controls visibility (`:67`).

**Our state is at parity** on the solver (`da:apps/web/app/components/layout/app-frame-columns.ts:19-32` against
DSH `columns.ts:11-31`, with the 1314→1313 concede-then-close pair pinned in
`da:apps/web/app/components/layout/app-frame-columns.test.ts:40`), on no-reopen-on-widening
(`da:apps/web/app/components/layout/app-frame.tsx:216-221`) and on keep-mounted tab bodies. Dockkit splits,
floating panes and undo are rejected: one rail with one real tab is the product
(`da:apps/web/app/components/layout/right-rail-tabs.ts:1-8`).

## 5. Settings

An 800 × 800 modal sheet, not a route: navigation is the `settings.section` list, General hosts a
`settings.general.item` list, Plugins hosts `settings.plugins.tab` pages, and onboarding mounts one step at a time
(`packages/client/ui-settings-general/README.md:25,32`). Writes are staged per card: a field shows its effective
value (user over composition over schema default) and is **overridden by presence in the user layer, never by value
comparison**; a save is one revision-fenced opaque path-op mutation and a conflict keeps the drafts
(`packages/client/ui-primitives/src/settings-form/form-model.ts:1-30,36-44`, `ui-settings/README.md:34`). Reset
stages a clear back to the composition layer (`settings-form/fields.tsx:4,30-39`). An invalid draft **blocks** the
save instead of being dropped; a refused write refreshes the latest values and the card states the failure
(`form-model.ts:96-116`). A page whose namespace the Host does not serve renders nothing (`ui-settings/README.md:40`).

**Our state:** routes plus a hub of cards (`da:apps/web/app/features/settings/sections.ts:32-84`), which are
deep-linkable, back-button correct, and pinned by a hub test. DSH's sheet exists because a section is contributed
at runtime by a plugin that may not be loaded. Keep ours. D3 added the override badge, per-field reset and dirty
tracking to Shell and Agent loop; Context, Subagents and General still use the plain row, so the remaining
form-consistency work is a follow-up rather than a missing half.

## 6. Commands, triggers, shortcuts and context menus

- **Commands.** `/` is one pipeline — `input` → `leadingInput` → a registered spec → `popupSelect`/`action`, else
  `execute`. Space/Enter adjudication polls per-source `matchSpace`/`matchEnter` in registration order, and a
  source may refuse a submission it cannot consume whole, so a command line is never silently downgraded to a
  prompt (`packages/client/ui-commands/README.md:12`, `ui-input-trigger/README.md:32`).
- **Triggers.** One grouped menu for `/`, `@` and the `+` button; a dismissed token stays dismissed for the same
  query, so restoring the caret never reopens it (`ui-input-trigger/README.md:32`). We already have that shape
  inside `da:packages/client-chat/src/hooks/use-chat-trigger-menu.ts:12-25` — in the feature, not as a named seam.
- **Shortcuts.** A registry plus a searchable reference (`Mod+/`), an inline recorder that rejects a combination
  already occupied by an editable or fixed action, per-row Remove/Restore Default, a footer `Restore All Defaults`
  with an override count that hides at zero, `dsh.keybindings.v1` persistence, and a stale-revision confirmation
  that must be re-confirmed (`packages/client/ui-shortcuts/README.md:28,36`). That is roadmap D2; the contract is
  the evidence.
- **Context menus.** Contributed by *target family*, not by component: `getTriggerProps(target, handlers?)` handles
  right-click, Shift+F10 and the ContextMenu key, captures the target before focus moves, and yields when an
  existing handler called `preventDefault()`; each provider gets a 1000 ms budget and is aborted and omitted with
  visible feedback when it times out (`packages/client/ui-context-menu/README.md:28,30`). `commandId` supplies a
  row's keycap without ever dispatching (`:38`).

## 7. Candidates

1. **Context-menu target registry.** Right-click, Shift+F10 or the ContextMenu key on a session, workspace, tool row
   or file opens the actions registered for that *target family*, resolved lazily with a per-provider timeout.
   *Evidence:* `packages/client/ui-context-menu/README.md:28` (1000 ms budget, timed-out providers aborted and
   omitted with visible feedback), `:30` (`getTriggerProps` captures the target before focus moves and yields to an
   existing `preventDefault`), `:38` (`commandId` keycaps). *Lands:* a target-keyed action registry beside
   `da:packages/client-ui-slots/src/registry.ts`, a provider and trigger hook in `da:apps/web/app/components/layout`
   for session and workspace rows and in `da:packages/client-tools` for tool rows; Base UI's `ContextMenu` carries
   dismissal and portal rules. *Difference:* session actions are hover/focus-revealed buttons today; the row's
   action cluster also reveals on `:focus-within`
   (`da:apps/web/app/features/ai/ui/chat-session-list.module.css:726-732`; recorded at
   `da:apps/web/app/features/ai/ui/chat-session-row.tsx:109-112`), so the open question is only whether right-click
   should join that strip. M / medium-low (dismissal, keyboard, portal), and it needs an answer to "does the
   product want right-click actions".
2. **Radius and corner-shape sheet invariants with an exemption ledger.** (Landed — DSR-13, `be27629f`.) Publish
   the role→radius table and add a scanner that rejects any literal `border-radius` (or an unknown `--da-radius-*`
   name) in a `.module.css`, allowing ≤4 px drawings, circles and pills plus exact per-file/per-selector records;
   the same harness checks that every full-round radius pairs `corner-shape: round`. *Evidence:*
   `docs/ui-radius.md:30-38,39,48`;
   `packages/client/ui-theme/tests/radius-styles.client.spec.ts:1-45` (the 4–99 px band, `var()` names checked
   against the sheet); `tests/expected/radius-exceptions.expected.json:1-8` (file → selector+declaration, never a
   whole-package exemption); `packages/client/ui-theme/src/styles/corner-shape.css:11` (a superellipse deforms a
   pill, so `corner-shape: round` is paired at the declaration). *Lands:* nothing —
   `da:packages/ui-theme/src/radius-styles.test.ts:169-219` scans every source sheet for off-ladder literals,
   unknown `--da-radius-*` names and unpaired full-rounds and matches the exact ledger
   (`da:packages/ui-theme/src/radius-exceptions.json`, `[]`); `theme-contract.test.ts:52-142` enforces nine
   token-sheet invariants, not only literal colours. *Difference:* nothing visible — the baseline is clean and a
   pill cannot gain a squircle. S / low — the scanner and the empty ledger are already in place.
3. **A connection retry that cannot flicker.** An attempt stays visible ≥800 ms, dots advance every 500 ms, the
   recovered pill holds 2 s and fades 150 ms, and startup plus healthy operation stay silent.
   *Evidence:* `packages/client/ui-settings-general/README.md:32`. *Lands:*
   `da:apps/web/app/components/layout/connection-status.tsx:24-29` — the phase map, label and `StateDot` exist; the
   minimum-visible rule does not. *Difference:* a 200 ms blip no longer flashes "Reconnecting" then "Connected".
   S / low.
4. **A DPR-aware hairline token.** (Landed — DSR-15, `3d4a0347`.) One root variable updated by a single
   device-pixel-ratio listener: width 0.5 px rounded down to whole device pixels with a one-device-pixel minimum,
   restored on disposal.
   *Evidence:* `packages/client/ui-theme/README.md:64`. *Lands:* nothing — the token shipped as DSR-15
   (`3d4a0347`): `--da-dpr` and `--da-hairline` are declared at `da:packages/ui-theme/src/tokens.css:40-41`, the
   shell paints the ratio at `da:apps/web/app/root.tsx:146`, one `matchMedia` listener owns it at
   `da:apps/web/app/theme.ts:93-127`, the feature sheets draw their borders with `var(--da-hairline)`, and
   `da:packages/ui-theme/src/hairline-styles.test.ts:61-90` rejects any literal outside the token sheet's four
   elevation strokes (`tokens.css:370-379`). *Difference:* neutral borders stay exactly one device pixel at 1× and
   2× instead of a browser-rounded half pixel. S / shipped — the token is in the theme.
5. **Phase-locked loaders.** Loaders started at different moments rotate out of phase; DSH pins both animations to
   document time zero on mount and on every restart (`packages/client/ui-primitives/src/StateDot.tsx:14`,
   catalogued at `README.md:58`). *Lands:* present — `da:packages/ui-primitives/src/state-dot.tsx:28-52` pins
   every animation's `startTime` on mount and again on `animationstart` (wired at `:63`; tested at
   `da:packages/ui-primitives/src/primitives.atoms.test.tsx:266-288`, landed `24558bcf`), so adjacent running rows
   stay in step; the sheet (`da:packages/ui-primitives/src/state-dot.module.css:52,69`) carries the two
   animations the pin targets. *Difference:* a stack of running tool rows breathes in step. S / low.
6. **`AnimatedRows` for the session rail.** Keyed movement, 200 ms glide with 100 ms enter/exit fades, starts only
   after local pointer or keyboard input, honours reduced motion, animates only rows intersecting both list and
   window, keeps every row mounted, and the parent is positioned for the inert exit overlay
   (`packages/client/ui-primitives/README.md:61`). *Lands:* `da:apps/web/app/features/ai/ui/chat-session-list.tsx`.
   *Difference:* pinning or regrouping a session no longer teleports the rows below it. M / medium (motion taste
   plus the "only after local input" gate).

## 8. Open threads (recorded, not investigated)

The code-highlighter decision is recorded in
the retired notes corpus (git history):
the facade uses shiki's bundled `catppuccin-frappe` rule map and the flavor sheet's named
`--shiki-*` palette variables. One theme item remains:

1. **Catppuccin v0.7.0 UI palette.** The locally running DSH runtime at `http://127.0.0.1:3080/`
   ships a Catppuccin theme updated to v0.7.0. The shiki-syntax values are checked: Shiki 4.6.0's
   bundled themes and the installed plugin 0.7.3's `SHIKI_TOKENS` use the same values as
   `da:packages/ui-theme/src/themes/catppuccin.css`, so the syntax palette needs no regeneration.
   A full diff of the plugin's UI palette against that sheet, and the `tokens.css` alias decision,
   remain. Macchiato and Mocha are a separate flavour decision; the app exposes two.

## 9. Rejected

- **`ui-dockkit` splits, floating panes and undo**: needs a pane model and a per-session surface we do not have.
- **`ctx.theme.register` and `ThemeDefinition.icons` sprite replacement**: one local user, two flavours, one icon
  set; a runtime theme and icon registry is plugin-market infrastructure.
- **`chain`/`hoc` slots, Component Factories, store seats**: no plugin runtime; three kinds cover the consumers.
- **`bootThemeInjections` (head CSS plus a body script)**: superseded by SSR-rendered attributes from a cookie
  mirror.
- **`SearchBlock`/`WebBlock` cards**: no search tool exists, and `web_fetch` (D6) lands its Markdown in the
  generic tool row; a dedicated card would add no reading.
- **`ui-settings-account`, `ui-settings-models` account surfaces, `ui-settings-plugins` inventory,
  `ui-model-selection`**: no accounts, no plugin market; model selection is a composer concern we own.
- **`ui-sidebar-browser` and `ui-sidebar-documentpreview`**: preview surfaces with no host capability behind them.
- **A `disabledReason` menu row** (`packages/client/ui-primitives/README.md:52`): a good contract, but no menu row is
  disabled *with a reason* today; it opens on the first real case.
- **Product-analytics report calls, i18n, UA heuristics**: out of scope by policy.

## 10. Decisions this page cannot make

1. **Context menus:** does the product want right-click actions at all, or is the hover-revealed button the ratified
   model? If yes, which family first — session rows, workspace rows or tool rows?
2. **D3 scope:** a per-field override badge plus reset over the existing patch write (small), or revision-fenced
   saves with a new wire field (correct under two open tabs, but a contract change)?
3. **Settings shape:** keep the route plus hub, or move to DSH's sheet? Recommendation: keep ours — the sheet only
   pays when sections load at runtime.
