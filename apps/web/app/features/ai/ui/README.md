# AI Chat UI

## Overview
The browser-only surfaces of the dashboard chat feature: the session rail, the session header's meta seats, the right rail's changes panel, the blank New Session hero, and the pure models and state hooks behind them. `components/layout/nav-main.tsx` seats `ChatSessionList`, `site-header.tsx` seats `ChatHeaderTitle`, `right-rail.tsx` seats `ChatChangesPanel`, and `routes/dashboard/chat/index.tsx` seats `ChatWorkspaceChip` and `ChatDirectoryPicker`. Components reach the host only through `app/client.tsx`'s `useClient` or callbacks handed down by the rail; the rail, header and right rail share the one published chrome value (`session-chrome.tsx:SessionChrome`).

## Interface
- Rail and tree: `ChatSessionList` (props `firstPaint`, `topRow`) renders `deriveGroups` output through `ChatSessionRow` and `ChatWorkspaceItem`, with search (`deriveSessionSearchRows`, `SEARCH_RESULT_LIMIT`) and the view menu (`chat-session-list.tsx:ChatSessionList`, `session-list-groups.ts:deriveGroups`).
- Rail state hooks: `useSessionListPreferences` (preferences and migration), `useSessionListMutations` (dialogs and host writes), `useSessionListDrag` (two drag machines), `useSessionListWatermarks` (watermark state) (`use-session-list-preferences.ts:SessionListPreferences`, `use-session-list-mutations.ts:SessionListMutations`).
- Session hero: `ChatWorktreeOption` renders the branch pill and labelled first-send checkbox in `ChatPanelChrome.heroAccessory`; the view-only offer hook owns readiness and checked state (`chat-worktree-option.tsx`, `../hooks/use-session-worktree.ts`).
- The schedule header shortcut filters all statuses by `targetSessionIdOf` for the current session, never by receipts or creator; task titles open the [global schedule feature](../../schedules/README.md). Blank headers seat no menu.
- Header seats: `ChatHeaderTitle` composes `ChatChangesChip`, `ChatSubagents`, `ChatJobsPopover` with `ChatJobRow`, and `ChatSchedulesPopover` (`chat-header-title.tsx:ChatHeaderTitle`).
- Chrome context: `SessionChromeProvider`/`useSessionChrome` carry id, blank, title, workspace, git, gitError, jobs, todos, `onStopJob` and `onReadJobOutput` (`session-chrome.tsx:SessionChrome`).
- Pure models: `job-list-model.ts` (labels, window constants, `ordered`, `isObservable`), `schedule-list-model.ts:groupSchedules`, `subagent-catalog.ts:indexByParent`, `session-label.ts:sessionHeading`, and the preference codecs in `archived-sessions.ts`, `closed-folders.ts` and `view-options.ts`.
- Hooks: `use-jobs-list-state` (list state and its timers), `use-subagent-menu` (focus and expansion), `use-title-marquee` (pointer marquee) (`use-jobs-list-state.ts:useJobsListState`).
- Dialogs and cards: `ChatRenameDialog`, `ChatWorkspaceRenameDialog`, `ChatStopArchiveDialog`, `RailHoverCard`, `ChatWorkspaceHoverCard`, `ChatSessionStatusDot`, `SessionPinIcon`.
- No child directories; its data helpers live in [../workspaces/README.md](../workspaces/README.md).

## Invariants
- `deriveGroups` never renders a subagent-origin session as a row, partitions each member set pinned-first, applies the archived filter, and in tree mode returns pre-order with each group's `depth`; under `only` a member-less workspace contributes no header (`session-list-groups.ts:deriveGroups`).
- In `workspace-tree`, `nestGroupSessions` returns pre-order rows so a parent draws before its child; `ChatSessionRow` draws the depth and a fork mark when `parentId` is recorded. A missing, archived-filtered or cross-workspace parent leaves the fork a root, and a cycle is cut at the earliest member by `createdAt` then `id` (`session-list-groups.ts:nestGroupSessions`).
- Watermarks only rise: `raiseWatermarks` returns its input when nothing rises, and auto-raising stops at `SESSION_WATERMARK_AUTO_MAX` (`session-list-watermark.ts:raiseWatermarks`).
- The preference readers never write: state is seeded from the first-paint props, and a one-time layout-effect migration adopts the pre-mirror localStorage records only when the loader reported `default` (`use-session-list-preferences.ts:useSessionListPreferences`).
- `view_options` is refused unless both mode halves are known words; the optional third part is `0` or `1`, and a legacy two-part value parses with `nestForks` off. A folders cookie past `MAX_FOLDERS_COOKIE_LENGTH` is not mirrored (`view-options.ts:parseViewOptionsCookie`, `closed-folders.ts:serializeClosedFoldersCookie`).
- The chrome provider dedupes on its fact key and ignores the callback fields, so an unchanged republish is a no-op; `useSessionChrome` throws outside its provider (`session-chrome.tsx:chromeKey`, `session-chrome.tsx:useSessionChrome`).
- The worktree control renders no absent offer, derives detached copy from `git.head`, and associates a disabled reason with the checkbox. Ticking changes only local intent; the first prompt submit carries the write (`chat-worktree-option.tsx`).
- A title is used only when the host supplied one: an untitled session reads `New session`, never the id (`session-label.ts:sessionHeading`).
- The row's mark is the session's own durable run status, gated by `completionUnread`; `resolveSessionRailMark` returns the display-only `subagents` mark while a direct subagent still runs after that turn rested, labeled with the activity copy (`1 subagent running`), and a live, waiting, failed or stopped turn keeps its own mark (`chat-session-status.tsx:resolveSessionRailMark`). The activity mark never becomes a `SessionRunStatus` on the wire, and the card suppresses its recorded status line while the subagent line states the activity.
- The jobs popover owns no query, poll or live feed: the roster is a prop, a stop is `onStopJob`, an expansion is one `onReadJobOutput` snapshot (`chat-jobs-popover.tsx:ChatJobsPopover`). Cached rows remain visible but stop and output access are disabled while process health is not ready.
- Rail runtime menus, create and drag are disabled on health loss; session navigation, search and local view/folder preferences remain usable (`chat-session-list.tsx`, `use-session-list-drag.ts`).

## Side Effects
- Browser persistence: `localStorage` keys `da-view-options`, `da-archived-filter`, `da-closed-workspace-folders`, mirrored into first-paint cookies through `components/layout/tree-first-paint.ts` (`use-session-list-preferences.ts:useSessionListPreferences`).
- Host mutations through injected deps: session rename/archive/unarchive/delete/fork/pin, workspace create/rename/delete, `moveSessionInWorkspace`, `moveWorkspace`, `sessionActivity` (`use-session-list-mutations.ts:SessionListMutationDeps`, `use-session-list-drag.ts:SessionListDragDeps`).
- Clipboard writes for Copy path/id and for a job's retained output; the changes chip records a right-rail tab request instead of navigating (`chat-workspace-hover-card.tsx:WorkspaceHoverContent`, `use-session-list-mutations.ts:copySessionId`, `use-jobs-list-state.ts:copyJobOutput`, `chat-changes-chip.tsx:ChatChangesChip`).
- Timers and animation: the 2s status line, the 1s display clock, the 3s arm / 4s failure / 2s copy windows, the marquee `requestAnimationFrame` loop and the subagent menu's focus save and restore (`use-session-list-mutations.ts:showStatus`, `use-jobs-list-state.ts:useJobsListState`, `job-list-model.ts:KILL_ARM_MS`, `use-title-marquee.ts:useTitleMarquee`, `use-subagent-menu.ts:useSubagentMenu`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
