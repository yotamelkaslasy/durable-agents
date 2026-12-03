# dashboard — the dashboard shell

## Overview
The `/dashboard` shell: a three-track `AppFrame` (sidebar | center | right rail), the sidebar tree and
site header, and the route `Outlet`. The index redirects to chat (`index.tsx:DashboardIndexRedirect`);
the layout loader is the first-paint seam for every cookie-backed preference (`route.tsx:loader`).

## Interface
- `route.tsx:DashboardFirstPaint` / `route.tsx:loader` — rail, sidebar and tree first-paint values; the server branch reads the request `Cookie` header and the client branch the document's jar.
- `route.tsx:DashboardLayout` — default export; composes `AppFrame`, `AppSidebar`, the process-owned `HostHealthBanner` above `SiteHeader`, `Outlet`, `DocumentTitle` and the per-session right rail seat (`RightRailSeat`).
- `index.tsx:DashboardIndexRedirect` — default export; `<RedirectTo to="/dashboard/chat" />`.
- Children: [./chat/README.md](./chat/README.md), [./schedule/README.md](./schedule/README.md), [./settings/README.md](./settings/README.md).

## Invariants
- The loader is the one first-paint seam: the server cannot read `document.cookie` or `localStorage`, so both renders start from one serialized value and the props are initial state only (`route.tsx:DashboardFirstPaint` comment).
- The right rail exists only for a chat session: `rightbar` is passed only when `useMatch("/dashboard/chat/:sessionId")` names one, and it renders the published session chrome or its absent states (`route.tsx:DashboardLayout`, `route.tsx:RightRailSeat`).
- The main section swaps its scroll treatment by `pathname.startsWith("/dashboard/chat")`, so a non-chat page never renders the chat layout (`route.tsx:DashboardLayout`).

## Side Effects
- The index route sends a replace navigation to `/dashboard/chat` (`index.tsx:DashboardIndexRedirect`, `apps/web/app/components/redirect-to.tsx:RedirectTo`).
- A committed right-rail drag writes the `rail_width` cookie through `persistRailWidth` (`route.tsx:DashboardLayout`).
- The loader only reads cookies; it writes nothing (`route.tsx:loader`). Health arrives from the post-mount client provider, not the loader; the banner renders on unavailable health without a runtime grant.

## Verification
- Run: `pnpm --filter @durable-agents/web test`
