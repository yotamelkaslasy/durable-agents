# Icons

## Overview

The hand-authored 16 px SVG glyph set of `@durable-agents/ui-primitives`. `glyphs.tsx` holds the artwork and the per-weight exports, `catalog.ts` maps each family to the weights this package ships, `props.ts` holds the shared prop type and stroke constants, and `index.ts` is the barrel that `src/index.ts` re-exports. The set exists so the package renders its own glyphs and reaches for no icon library.

## Interface

- `IconProps` with optional `size` and `className`, plus `ICON_REGULAR_STROKE = 1` and `ICON_MEDIUM_STROKE = 1.3` — `props.ts:IconProps`.
- Glyph components, exported from `index.ts` as `<Family>Regular` or `<Family>Medium`; `IconProps` is the only type re-exported there.
- `GLYPH_FAMILIES: Record<string, GlyphFamily>` maps a family to its shipped weights and components — `catalog.ts:GLYPH_FAMILIES`; `GlyphWeight`, `GlyphComponent` and `GlyphFamily` (a `Partial` record) describe the table — `catalog.ts:GlyphWeight`.
- The internal `Glyph` root renders `viewBox="0 0 16 16"`, `fill="none"`, `stroke="currentColor"`, `aria-hidden="true"`, default `size` 16 and the weight `strokeWidth`, forwarding remaining SVG props — `glyphs.tsx:Glyph`.
- `icons.map.json` records each family's weights, the surface area that names it (`covers`), optional `uses` and a `note`.
- No subdirectories.

## Invariants

- An export weight is its suffix (`Regular`/`Medium`) and its family is the name without that suffix — `icons.test.tsx:declared`.
- `glyphs.tsx`, `catalog.ts:GLYPH_FAMILIES`, both barrels and `icons.map.json` must agree in both directions; an unmapped declared glyph, a mapped but undeclared glyph, or a weight mismatch fails `icons.test.tsx`.
- Every mapped glyph is re-exported from `icons/index.ts` and from the package barrel, with no stale re-export left behind — `icons.test.tsx` ("re-exports every mapped glyph from both barrels").
- Coverage entries must name a known area, carry a non-empty `note`, and keep `uses` positive when present — `icons.test.tsx`, `AREAS`.
- Glyphs are decorative and inheritable: 16 px, `currentColor`, `aria-hidden="true"`, stroke width 1 or 1.3 by weight, and painted descendants use only `currentColor` or `none` — `icons.test.tsx` ("paints a 16px box...").
- No glyph may render a literal colour in its markup — `icons.test.tsx` ("renders every glyph with no inline colour or size style").
- A `GlyphFamily` is partial by design: a surface may ship one weight rather than every weight — `catalog.ts:GlyphFamily`.
- The set renders its own art: no file under `src` may import the retired `lucide-react` package in any import shape — `icon-boundary.test.ts:walk`.

## Side Effects

- None

## Verification

- Run: `pnpm --filter @durable-agents/ui-primitives test`
