# Chat Hooks

## Overview
Browser-only React hooks that own one behavior each: the fold clock that animates a closing disclosure, scroll-follow intent for a growing scroller, the capped process body's scrollport, the find-and-reveal collapse, the composer trigger menu's keyboard, attachment intake, clipboard feedback, the double-Escape stop, the live activity label's dwell, tool-call presentation, the calendar-day seat and work-details hydration. They read DOM geometry and React state, keep no durable data, and a caller supplies every host fact.

## Interface
- `fold-motion.ts`: `foldProgress`, `foldOpacity`, `motionEnabled`, `FoldLanding`, `foldScrollTop`, `bindFoldScroll`, `foldScrollIsWriting`, `collapseElement`, `cancelCollapse` and `cancelFoldLanding`.
- `scroll-follow.ts`: `ScrollMetrics`, `scrollMetrics`, `FOLLOW_THRESHOLD_PX` and the `ScrollFollow` class.
- `use-process-scroll.ts`: `useProcessScroll`, returning `edges`, `events` and `initialize`.
- `use-searchable-hidden.ts`: `useSearchableHidden`.
- `use-calendar-day.ts`: `useCalendarDay`.
- `use-chat-attachment-behavior.ts`: `useChatAttachmentBehavior` and `ChatAttachmentBehaviorParams`.
- `use-chat-trigger-menu.ts`: `useChatTriggerMenu`, `ChatTriggerSource` and `ChatTriggerMenuState`.
- `use-clipboard-copy.ts`: `useClipboardCopy` and `UseClipboardCopyOptions`.
- `use-double-escape-stop.ts`: `useDoubleEscapeStop`, `DoubleEscapeStopOptions` and `DOUBLE_ESCAPE_MS`.
- `use-stable-live-activity-label.ts`: `useStableLiveActivityLabel` and `LiveActivityLabel`.
- `use-tool-call-presentation.ts`: `useToolCallPresentation`, `ToolCallPresentation`, `resolvedOf`, `shellOutputOf`, `failureTextOf` and `toolCallFailureMessage`.
- `use-work-details.ts`: `useWorkDetailsPreferences`.
- No subdirectories.

## Invariants
- The fold clock is upstream's: 70 ms fade, 50 ms close delay then 110 ms close with a smoothstep ease, and reduced motion commits at once (`fold-motion.ts:FOLD_FADE_MS`, `fold-motion.ts:motionEnabled`).
- The fold batch owns the scroller while it runs; it reports `foldScrollIsWriting`, and a reader gesture cancels only the tail landing while the boxes finish (`fold-motion.ts:foldScrollIsWriting`, `fold-motion.ts:cancelFoldLanding`).
- Follow intent is one `ScrollFollow` instance: an 80 px near-bottom threshold, reader movement re-samples the pin, a scroll up cancels an animated tail, and `interrupt` stops a smooth scroll (`scroll-follow.ts:ScrollFollow`, `scroll-follow.ts:FOLLOW_THRESHOLD_PX`).
- A body that is not a scrollport reports no edges and discards its seed; a restored-open body is seeded in a layout effect before first paint, running at its tail and settled at its top (`use-process-scroll.ts:useProcessScroll`).
- A body kept for browser find stays mounted under `hidden="until-found"` and `beforematch` opens its owner; a collapse that would hide the focused element reveals instead (`use-searchable-hidden.ts:useSearchableHidden`).
- The trigger menu is the single keyboard owner for every source: one capture-phase listener on the textarea, one `{source, index}` highlight, Enter settles, Tab drills a drillable row, Escape/Shift+Tab dismiss, and a pending group refuses to settle (`use-chat-trigger-menu.ts:useChatTriggerMenu`).
- Attachment intake starts reads concurrently but serializes appends on one queue; a completion whose session, `canAccept` or draft changed is discarded, and both caps are re-checked against the draft at append (`use-chat-attachment-behavior.ts:useChatAttachmentBehavior`).
- Double Escape stops a live run only, within 500 ms, and never from inside a `[data-slot="dialog-content"]` dialog (`use-double-escape-stop.ts:useDoubleEscapeStop`, `use-double-escape-stop.ts:DIALOG_SELECTOR`).
- A live group label holds a minimum 150 ms window while running; a settled group shows the desired label immediately (`use-stable-live-activity-label.ts:useStableLiveActivityLabel`).
- Tool-call presentation reads only `ToolCallView`: the resolved result is `details ?? parsed(output)`, status comes from `statusFor(rowState, outcome)`, and the failure sentence prefers the host's error diagnostics (`use-tool-call-presentation.ts:useToolCallPresentation`).
- The calendar "now" seat holds exactly one timer to the next local midnight, re-armed from its own callback (`use-calendar-day.ts:useCalendarDay`).

## Side Effects
- Installs a `window` keydown listener while a run can stop, and a capture-phase keydown listener on the textarea while a trigger menu is open (`use-double-escape-stop.ts:useDoubleEscapeStop`, `use-chat-trigger-menu.ts:useChatTriggerMenu`).
- Uses timers and animation frames: the fold rAF, smooth scroll writes, the 150 ms label hold, the midnight re-arm and the clipboard feedback window (`fold-motion.ts:tick`, `use-stable-live-activity-label.ts:useStableLiveActivityLabel`, `use-calendar-day.ts:useCalendarDay`, `use-clipboard-copy.ts:clipboardCopy`).
- Writes DOM geometry directly: collapse height/margin/opacity/overflow, `scrollTop`/`scrollTo`, `hidden` attributes and `data-chat-motion` (`fold-motion.ts:collapseElement`, `scroll-follow.ts:writeTop`, `use-searchable-hidden.ts`).
- Writes the clipboard and sends the two copy toasts, "Copied to clipboard." and "Clipboard API not available." (`use-clipboard-copy.ts:clipboardCopy`).
- Reports refused attachments and dropped over-cap files as error toasts, and runs the file read the composer's intake performs (`use-chat-attachment-behavior.ts:addFiles`).
- Hydrates work-details preferences from the browser store after paint (`use-work-details.ts:useWorkDetailsPreferences`).
- No network or transport access; the hooks read DOM state, timers, React state or this package's own stores (`use-chat-attachment-behavior.ts:useChatAttachmentBehavior`, `use-work-details.ts:useWorkDetailsPreferences`).

## Verification
- Run: `pnpm --filter @durable-agents/client-chat test`
