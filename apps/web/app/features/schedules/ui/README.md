# Schedule UI

The [schedule feature](../README.md) owns host-wide catalog derivations and tab-local creation recovery. These components consume the app client seam only.

- `schedule-catalog.tsx` composes the centered catalog heading/action, primitive status segments and input-group search, clock-led task rows with status badges, selected route links, and loading/empty/stale/failure feedback. Filtering and selection retain their URL state.
- `schedule-details.tsx` groups the title/status/actions, read-only instruction card, metadata rows and at most twenty inbox-admission receipts using existing primitives. Run now remains active-only; Delete requires confirmation. Browsing never activates or unarchives a target.
- `schedule-create-form.tsx` uses labelled primitive fields in Content, Destination and Timing sections with an action footer. It requires an explicit target kind and session/workspace, preserves unavailable recovered selections, and exposes frozen retry, reconciliation and explicit discard.
- `schedule-choice-field.tsx` is the feature-local labelled composition of the shared Select primitives, reused for target and timing choices; it never chooses an empty destination automatically.
- `schedule-timing-fields.tsx` exposes Once, delay, interval, daily, weekly, cron and RRULE. Once requires an explicit RFC 3339 offset; calendar zones remain explicit, with an inspectable browser-zone suggestion obtained after hydration. The host validates recurrence rules.
- Token-only styles are owned by `schedule-page.module.css` (catalog), `schedule-details.module.css` (read-only pane), and `schedule-editor.module.css` (creation form and rule controls). Shared controls retain the primitive styles. Route layout owns pane widths, independent scrolling and narrow-screen selection.
