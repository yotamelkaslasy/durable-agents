# schedule — catalog and selected pane

## Overview
The host-global Schedule branch, composed from the [schedule feature](../../../features/schedules/README.md).

## Interface
- `route.tsx` composes the catalog and child outlet; query parameters retain search/status across selection and close.
- `index.tsx` leaves the catalog full-width with no empty side pane; `new.tsx` seats the persisted creation form; `$taskId.tsx` seats read-only details.
- `route.module.css` centers the unselected catalog, reserves the adjacent detail/editor pane only when selected, and gives each pane its own scroll area. A container query shows only the selected pane when dashboard content is narrow; shared Button chrome closes the pane.

## Invariants
Host facts arrive only through `useClient`, never route loaders/actions. Selection is the URL. Closing restores the opener focus, falling back to the catalog heading. Browsing does not activate or unarchive a target.

## Verification
Run `vp run --filter @durable-agents/web test app/routes/dashboard/schedule/route.test.tsx`.
