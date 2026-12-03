# layout — the app shell

## Overview
The dashboard shell's structure and first-paint preferences: the three-track `AppFrame`, the collapsible
`Sidebar` primitive set and its drag rail, `AppSidebar`/`NavMain`/`NavUser`, `SiteHeader` with the
session title and conversation tabs, the right `RightRail`, the connection dot, and the cookie-mirror
modules the dashboard loader reads.

## Interface
- Frame: `app-frame.tsx:AppFrame` (the three-track grid, right-handle drag and concession order), `app-frame.tsx:useAppFrameRightbar`, `AppFrameProps`, `AppFrameRightbarState`; geometry in `app-frame-columns.ts:computeColumns` with `CENTER_MIN`, `SIDEBAR_MIN`/`MAX`/`DEFAULT`/`AUTO_COLLAPSE` and `RIGHTBAR_MIN`/`MAX_RATIO`/`DEFAULT_RATIO`.
- Sidebar: `sidebar.tsx:SidebarProvider`, `Sidebar`, `SidebarInset`, `SidebarMenu`, `SidebarMenuButton`, `SidebarRail`, `useSidebar`, `useSidebarRail`, `clampSidebarWidth`, `parseSidebarWidth`, `SIDEBAR_WIDTH_COLLAPSED`; `app-sidebar.tsx:AppSidebar`; `nav-main.tsx:NavMain`; `nav-user.tsx:NavUser`.
- Host health: `host-health-banner.tsx:HostHealthBanner` shows classified process-owned failure, explicit Recover only when allowed, and the safety warning before runtime grants exist; the dashboard layout seats it above the header.
- Header/title: `site-header.tsx:SiteHeader`; `session-title.ts:useOpenSession`; `tab-title.ts:tabAttention`/`browserTabTitle`/`APP_TITLE`; `document-title.tsx:DocumentTitle`; `connection-status.tsx:ConnectionStatus`/`ConnectionStatusView`; `expand-rail-button.tsx:ExpandRailButton`.
- Rail: `right-rail.tsx:RightRail`; `right-rail-tabs.ts:RIGHT_RAIL_TAB_KINDS`, `DEFAULT_RIGHT_RAIL_TAB_ID`, `RailFirstPaint`, `parseRailOpen`, `persistRailOpen`/`persistRailWidth`.
- First paint: `sidebar-first-paint.ts:SidebarFirstPaint`/`sidebarFirstPaintFromCookieHeader`/`persistSidebarOpen`/`persistSidebarWidth`; `tree-first-paint.ts:TreeFirstPaint`/`treeFirstPaintFromCookieHeader` plus `persistFoldersClosed`, `persistArchivedFilter`, `persistViewOptions`.

## Invariants
- The frame is the only owner of column geometry: a route passes a `rightbar` occupant, and one child is painted per grid track (omitting the sidebar column sends the conversation into the wrong track) (`app-frame.tsx:AppFrame`).
- Concession order is right-column width, then its track, before the center drops below `CENTER_MIN`; a later widen never reopens a column the frame already conceded (`app-frame-columns.ts:computeColumns`, `app-frame.tsx:AppFrame`).
- The rail is exactly one Changes tab; tab ids come from `client-store`'s request seam and jobs are the header popover, not a rail tab (`right-rail-tabs.ts:RIGHT_RAIL_TAB_KINDS`).
- Sidebar open state and rail geometry are separate contexts, so a drag frame does not re-render the session tree (`sidebar.tsx:SidebarStateContext`, `SidebarRailContext`).
- A first-paint preference is a cookie mirror read by the dashboard loader; `localStorage` stays the component's authority and the cookie is only the hint (`sidebar-first-paint.ts` header comment, `tree-first-paint.ts` header comment).
- Navigation seats Schedule immediately above Settings, including clock/gear tooltips when collapsed; nested URLs retain active state (`nav-main.tsx:NavMain`).
- The document title carries the rail's attention marks and the session title, or Schedule on its route branch; composer drafts never reach it (`tab-title.ts` header comment, `document-title.tsx:DocumentTitle`).
- A terminal connection refusal is never auto-retried: the status row's only recovery is a page reload (`connection-status.tsx:ConnectionStatus` header comment).

## Side Effects
- Cookie writes: `rail_state`/`rail_width` (`right-rail-tabs.ts`), `sidebar_open`/`sidebar_width` (`sidebar-first-paint.ts`), `folders_closed`/`archived_filter`/`view_options` (`tree-first-paint.ts`); all use a seven-day lifetime.
- `localStorage` writes `da-sidebar-open`/`da-sidebar-width` (`sidebar.tsx:writeStored`).
- Window keydown listener for Cmd/Ctrl+B (`sidebar.tsx:SidebarProvider`), pointer capture and `document.body` cursor/user-select during a rail drag (`sidebar.tsx:SidebarRail`), a `ResizeObserver` and animation-settle timer (`app-frame.tsx:AppFrame`).
- `document.title` assignment from the open session's facts (`document-title.tsx:DocumentTitle`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`