# ui-primitives/src

## Overview

The source of `@durable-agents/ui-primitives`: token-driven React controls, surfaces and data-display cards, each paired with a CSS Module, plus the icon set in `icons/` and the Markdown renderer in `markdown/`. `index.ts` is the package barrel; the package depends on `@base-ui/react` and `clsx`, and its sheets read the `--da-*` theme tokens rather than literals. It owns no tokens.

## Interface

- Barrel `index.ts` — controls and surfaces: `AlertDialog*`, `Alert*`, `AttachmentRail`, `Avatar*`, `Badge`, `Button`, `Card*`, `Collapsible*`, `Dialog*`, `DropdownMenu*`, `Empty*`, `Field*`, `Input`/`Textarea`, `InputGroup*`, `Kbd`/`KbdGroup`, `Label`, `Pill`, `Popover*`, `ScrollArea`/`ScrollBar`, `SegmentedControl`, `Select*`, `Separator`, `Skeleton`, `Spinner`, `Switch`, `Tag`, `Toggle`, `Tooltip*`.
- Barrel `index.ts` — data display and chrome: `BrandMark`, `DiffBlock`, `DisclosureRow`, `JsonBlock`, `JsonTree`, `MenuGroup`/`observeStickyMenuGroups`, `MenuSurface`, `PathLabel`, `RunningStatus`, `SettingsArtwork*`, `StateDot`, `TerminalBlock`, `TextShimmer`.
- `BrandMark` (`brand-mark.tsx:BrandMark`) and `SettingsArtwork*` (`settings-artwork.tsx`) are the fixed-palette artwork: they carry their own colours instead of `currentColor`, draw on their own viewBoxes (32 and 36) and take `{ size, className }` — that is why neither lives in the monochrome icon set.
- Helpers: `cn` (`cn.ts:cn`), `writeClipboard` (`clipboard.ts:writeClipboard`), `focusWithoutRing` (`focus.ts:focusWithoutRing`), `headTailCap` (`head-tail-cap.ts:headTailCap`), `INPUT_MODALITY`, `INPUT_MODALITY_ATTRIBUTE` and `pointerModality` (`input-modality.ts`), `normalizeTerminalOutput` (`terminal-output.ts`), and the file-type layer `classifyFileType`, `fileExtension`, `FileTypeIcon`, `CODE_FILE_TYPES`, `isCodeFileType`, `isLinkCodeExtension`.
- Subdirectories: [icons](./icons/README.md) and [markdown](./markdown/README.md).

## Invariants

- Top-level `*.module.css` sheets are camelCase classes with no `:global`, no literal colour, no raw `z-index`, no `--dc-`/`data-dc-`/`dashboard-chat` remnants, and consume `--da-` tokens — `primitives.sheets.test.ts:primitive sheets`.
- Components such as `Button`, `Badge` and `Card` publish `data-slot` and their variant/size as `data-*` attributes the sheet selects on (`button.tsx:Button`, `badge.tsx:Badge`, `card.tsx:Card`); the behaviour spec asserts those attributes — `primitives.behavior.test.tsx:controls`.
- `focusWithoutRing` publishes `data-da-automatic-focus` and releases it on blur or the first navigation key; a destination that never took focus releases immediately, and the theme owns the paint — `focus.ts:focusWithoutRing`.
- `input-modality.ts` publishes `data-input-modality="pointer"` or `"keyboard"` on `document.documentElement`; pointer-down makes it pointer, focus-navigation keys make it keyboard, and composition or other keys do not — `input-modality.ts:INPUT_MODALITY_ATTRIBUTE`.
- `writeClipboard` reports only whether the host accepted the write and never claims success after denied permission; product copy stays with the caller — `clipboard.ts:writeClipboard`.
- `StateDot` is decorative (`aria-hidden`), so colour never carries state alone, and pins every animation in its loader to document time zero on mount and on each `animationstart` — `state-dot.tsx:syncSpinner`.
- `headTailCap` is pure arithmetic: past `maxLines` a body keeps its head and tail and drops the middle, and the caller slices its own rows with `headLines`/`tailLines` — `head-tail-cap.ts:headTailCap`.
- `normalizeTerminalOutput` strips PTY escape families, applies carriage returns, and honours erase-in-line so a redrawn line collapses to its last frame — `terminal-output.ts:normalizeTerminalOutput`.
- `observeStickyMenuGroups` captures group membership once at setup and returns the disposer; without `IntersectionObserver`/`ResizeObserver` it is a no-op and headings stay transparent — `menu-group.tsx:observeStickyMenuGroups`.
- `CodeFileIcon` substitutes a per-instance id into its embedded SVG artwork, so two icons of one type never share definitions — `code-file-icon.tsx:CodeFileIcon`.

## Side Effects

- In a browser, importing `input-modality.ts` installs capture-phase `pointerdown`/`keydown`/`focusin`/`blur` listeners on `window` and writes `data-input-modality` onto `document.documentElement` on changes — `input-modality.ts`.
- `focusWithoutRing` sets or removes `data-da-automatic-focus` and adds/removes element-level `blur`/`keydown` listeners — `focus.ts:focusWithoutRing`.
- Clipboard writes use the async Clipboard API or a hidden textarea plus `document.execCommand("copy")`; the textarea is appended to `document.body` and removed in `finally` — `clipboard.ts:writeClipboard`.
- `PathLabel` lazily creates a measurement canvas and caches measured widths in a module-level `Map` — `path-label.tsx:canvasMeasure`, `path-label.tsx:widthCache`.
- `observeStickyMenuGroups` creates viewport-scoped `IntersectionObserver`/`ResizeObserver` instances, toggles `data-stuck` on headings, and the returned disposer disconnects them and removes `data-stuck` — `menu-group.tsx:observeStickyMenuGroups`.

## Verification

- Run: `pnpm --filter @durable-agents/ui-primitives test`
