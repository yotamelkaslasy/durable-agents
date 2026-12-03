# Web app React performance: router, session rail, trajectory, subagents

Status: analysis only; no production code changed. Two throwaway probe files were created and
deleted. Live numbers come from the running dev server (`localhost:5173`, React 19.3.1, React
Router 8.5.1, Vite+ dev build, `StrictMode` on), measured through the connected browser.

Caveat: a parallel session edited `apps/web/app/components/layout/*` at 21:11 while these
measurements ran, so an HMR re-render can sit inside the interaction samples taken around then
(flagged per number). Dev builds are also 2-4x slower than production, and StrictMode
double-invokes render in dev. Treat all absolute values as upper bounds and the ratios as the
finding.

## 1. Live measurements

### Streaming a 447-row transcript (10 s window, tab focused)

| metric | value |
| --- | --- |
| React commits | 73 (p50 gap 94 ms, max 1001 ms) |
| long tasks (>50 ms) | 50 |
| main-thread time blocked | 3,204 ms / 10 s = **32 %** |
| worst tasks | 131, 120, 114, 110, 108, 106, 106 ms |
| DOM | 9,972 nodes total, 9,231 in the transcript |
| heap (Chrome, dev) | 123 → 250 MB during streaming |

Idle afterwards: 5 commits in 5 s (the 1 Hz run clock), **0 long tasks**. So the per-second
`RunningStatus` tick is a leaf re-render, and streaming commits are the load.

### Interactions (quiet page, tab focused)

| interaction | frame gap | long tasks | note |
| --- | --- | --- | --- |
| open subagent catalog (13 rows) | ≤ 20 ms | none | 394 ms on an earlier run when it collided with streaming |
| open Trajectory (first mount) | ≤ 20 ms | none | +629 nodes; 57 ledger rows mounted |
| Trajectory → Chat | ≤ 18 ms | none | pane stays mounted, `aria-hidden` |
| rail "Show 5 more sessions" | 50 ms | none | +800 nodes; 7 → 12 anchors |
| Settings route change | path < 16 ms | 74 ms | route mount in dev |
| chat → chat session switch | 166 / 211 ms spikes | 90, 167, 207 ms | rows never dropped (warm) |
| Settings → 467-row session (cold) | — | — | path at 67 ms, **first rows at 631 ms** |

### Pure derivation costs (node, median of 7; no React)

| input | deriveGroups (flat / tree) | watermarks | indexByParent |
| --- | --- | --- | --- |
| 100 sessions, 10 workspaces | 0.04 / 0.04 ms | 0.03 ms | 0.00 ms |
| 500 / 25 | 0.15 / 0.21 | 0.14 | 0.03 |
| 2,000 / 60 | 0.29 / 0.47 | 0.29 | 0.03 |
| 5,000 / 120 | 0.71 / 1.48 | 0.80 | 0.07 |

| entries | trajectoryRecords | timeline model |
| --- | --- | --- |
| 440 (550 records) | 0.62 ms | 0.05 ms |
| 2,000 (2,500) | 1.82 ms | 0.04 ms |
| 6,000 (7,500) | 5.96 ms | 0.01 ms |

**Read this first:** none of the derivations behind the rail, the subagent catalog or the
trajectory is a bottleneck. The cost is React rendering and DOM, exactly as in the transcript
report. Optimising derivations here would buy nothing.

## 2. React Router

What the router does per navigation:

- Route table: `app/routes.ts` — `dashboard` layout with `chat/:sessionId`, `settings/*`. No
  `lazy`, no `clientLoader`, no `HydrateFallback`, no `shouldRevalidate` anywhere
  (`grep` over `apps/web/app`).
- Both loaders are **cookie mirrors only** (`root.tsx:63-77`, `routes/dashboard/route.tsx:57-75`)
  and run in the browser on a client navigation. They re-read cookies on every route change even
  though cookies only change when the reader drags a handle or opens a rail.
- Session data never travels through the router (by design): the route renders
  `EMPTY_SESSION_VIEW` and subscribes to Chord (`$sessionId.tsx:43-51`,
  `use-session-view.ts:176-182`).
- On a `sessionId` change the hook **drops the frame during render**
  (`use-session-view.ts:165-174`: `setView(EMPTY_SESSION_VIEW)`) and then waits for the new
  subscription's first snapshot. There is no per-session cache, so every switch re-opens the
  session and remounts the whole transcript.
- Route modules are split per route in the production build (`route-*.js`: 212 KB and 4 KB) on
  top of the entry (`entry.client` 216 KB) and shared chunks (340-480 KB). Language grammars are
  separate lazy chunks (shiki-runtime 447 KB, katex 260 KB, graphql 371 KB, cpp 797 KB) — i.e.
  the heavy syntax-highlighting payload is not on the initial path.
- Session rows are **not** links: `ChatSessionRow` calls `navigate()` from an `onClick`
  (`chat-session-row.tsx:200-216`), so there is no `<Link prefetch>` opportunity and no
  cmd-click/open-in-new-tab.
- `entry.client.tsx:5-12` hydrates inside `startTransition`; `ScrollRestoration` is mounted
  (`root.tsx:169`).

Measured router cost:

- **Warm switch** (both sessions opened once): path change is immediate, then 2-3 long tasks of
  90-207 ms and 166/211 ms frame spikes — the new transcript's mount in dev.
- **Cold open**: 67 ms to the new pathname, **631 ms to the first rendered row** for a 467-row
  transcript. The gap is the session handle open + host read + presenter + serialize + mount, and
  the page shows `Loading history…` for it. This is the largest user-visible navigation cost in
  the app, and it is not a React cost — it is the missing per-session view cache plus the cold
  host round trip.

## 3. Session rail (navbar)

Facts:

- The roster lives in the app root as `useState` (`client.tsx:183`) and is handed out through a
  **new context object on every provider render** (`client.tsx:443-…`, the `value={{ … }}`
  literal). Every `useClient()` consumer — the route, the rail, the header, the subagent
  catalog, the right rail — re-renders whenever *any* client state changes: sessions,
  workspaces, schedules, connection phase, error.
- The dashboard layout re-renders on every navigation (`useLocation`, `useMatch`,
  `routes/dashboard/route.tsx:78-104`) and passes `sidebar={<AppSidebar …/>}`, so the rail
  re-renders on every route change too.
- `ChatSessionList` re-derives `deriveGroups` inline on every render
  (`chat-session-list.tsx:215-222`) — 0.04-0.7 ms, cheap, but there is no `useMemo` around it.
- `ChatSessionRow` is **not memoized** and receives freshly built props each render: nine
  callback closures from `mutations`, and a `drag.dragFor(...)` object per row
  (`chat-session-list.tsx:353-380`). Every rail render therefore re-renders every mounted row.
- The watermarks are the reason this is survivable: each group paints only 5-6 rows
  (`session-list-watermark.ts:29-36`), so 97 sessions produce ~7 rows and ~300 DOM nodes.
  "Show 91 more sessions" raises the mark by one page (5 rows) per click — measured 7 → 12
  anchors, +800 nodes, 50 ms frame gap.
- `useSessionListWatermarks` raises marks during render (`setStored(marks)` when the map
  changed), which can schedule a second render per rail render — the sanctioned
  adjust-during-render pattern, but it doubles rail work whenever a run starts or the open
  session changes.
- Subagent sessions are part of the same roster (filtered out of the tree by
  `deriveGroups:102`), so the rail's inputs grow with agent fan-out. 97 sessions today.

Cost: measured rail work is small at this size (0.1-0.8 ms derivation, ~7 rows). The risk is
structural, not current: one context for everything means a session-status or schedule tick
re-renders the transcript page, and unmemoized rows mean any rail render is a full rail render.
At 1,000+ sessions with frequent status writes this becomes visible.

## 4. Trajectory

Facts:

- The pane is a registered target (`client-trajectory/src/target.tsx:37-43`) and, once visited,
  stays mounted under `aria-hidden`/`inert` (`chat-panel.tsx:167-192`) — measured: 460 nodes of
  hidden pane, 10,046 for Chat.
- The ledger is virtualized (`chat-trajectory-ledger.tsx:145-160`: TanStack Virtual,
  `anchorTo: "end"`, `followOnAppend: "auto"`, fixed estimate per row) — 57 rows mounted for a
  550-record session. This is the one place in the app that already solves the long-list problem,
  and its recipe is worth copying into the transcript.
- `trajectoryRecords` is `useMemo`d on `entries` (`chat-trajectory-view.tsx:112-136`), but
  `entries` is a fresh array every streamed frame, so the memo never hits while streaming: 0.62 ms
  at 440 entries, 1.8 ms at 2,000, 6 ms at 6,000. The timeline model (0.04-0.05 ms) and the
  filters/folds are cheap by comparison.
- The pane receives a new `paneProps` object every frame (`chat-panel.tsx:111-138`) and is not
  memoized, so the toolbar, ledger and inspector all re-render per streamed commit even while
  hidden.

Measured: opening it on a quiet page is smooth (≤20 ms frame gap, no long task). The unmeasured
but code-certain cost is the hidden-pane re-render per streamed commit: one full
`trajectoryRecords` pass (0.6-6 ms) plus the virtualized ledger's ~57 rows.

## 5. Subagents

Facts:

- A subagent is a full session (`SessionSummary.origin: "subagent"`, `parentId`), published in
  the same roster. Nothing about a subagent transcript is shared with its parent's.
- The header catalog (`chat-subagents.tsx:62-90`) and the lineage switcher
  (`chat-subagent-switcher.tsx:60-70`) each build `indexByParent(sessions)` — a second pass over
  the roster per consumer, memoized on the sessions array identity (0.00-0.07 ms at 5,000
  sessions; negligible).
- `useSecondClock(open && anyRunning)` (`chat-subagents.tsx:81`) re-renders the whole open tree
  once a second while a child is running — 13 rows measured, fine, but it is per-second work that
  only the duration cells need.
- Opening a subagent is a chat-route navigation to its own session: the same cold-open cost as
  §2 (631 ms for 467 rows), plus the same full transcript mount. Measured from the live app: a
  new subagent session appeared mid-session ("New session 3min") and the roster changed under
  the open menu.
- The catalog is cheap because the roster is already complete: no per-row fetch, no lazy
  cascade. The expensive parts are the transcript mount and the root-context fan-out (§3).

## 6. Cross-cutting React findings

1. **One context for the whole client** (`client.tsx:443`): any client-state change re-renders
   every consumer, including the open transcript. The repo already has `createAppStore` with
   field selectors (`packages/client-store/src/create-app-store.ts`), so the fix has a home.
2. **No render boundaries below the route**: the transcript's only `memo`s are inside a row; the
   rail's rows, the trajectory pane and the header catalog are all plain functions receiving
   fresh objects.
3. **Fresh object graph per frame** (Chord decode) defeats identity memo everywhere — the
   transcript report's central finding, and the reason a value/signature comparison is required.
4. **Layout effects that force reflow per commit** (transcript scrollport, §6 of the transcript
   report) sit on the same critical path as these renders.
5. **A full-layout re-render per navigation**: `DashboardLayout` reads `useLocation`, so the rail
   and header re-render on every route change regardless of whether their data changed.

## 7. Options, in the order they should be tried

| # | Change | Expected effect | Risk / gate |
| --- | --- | --- | --- |
| 1 | **Per-session view cache** (bounded, in-memory, keyed by session id) so a warm return paints the last frame instantly and re-subscribes behind it. | Kills the 631 ms cold-open window on revisits; the biggest UX win in this report. | Must stay ephemeral and never become a mirror of host state (client-store invariant) → design decision. |
| 2 | **Split `useClient`** into a session-link context (stable callbacks) and data contexts (sessions, workspaces, schedules), or expose the stores with field selectors. | Stops a status/schedule tick from re-rendering the transcript page; the rail re-renders only for roster changes. | Touches every consumer; design note + seam grep. |
| 3 | **Memoize rail rows and the trajectory pane** with value comparators, and stop rebuilding per-row payloads (`dragFor`, callbacks) each render. | Rail renders become row-count-insensitive; the hidden trajectory pane stops re-rendering per frame. | Local, mechanical; needs stable callbacks (`useCallback` with real deps). |
| 4 | **Hoist `deriveGroups` + watermarks into `useMemo`** keyed by (sessions, workspaces, prefs, currentSession). | Removes 0.1-0.8 ms per rail render and one render-during-render cycle when marks raise. | Trivial; watch the adjust-during-render ordering. |
| 5 | **`shouldRevalidate` on the dashboard loader** (cookies cannot change without a navigation the app initiates). | Skips a pointless loader run per navigation. | Trivial; verify the width/theme mirrors still update after a drag → route change. |
| 6 | **Make session rows `<Link>`s** (keep `navigate` for the menu paths), optionally `prefetch="intent"`. | Cmd-click/new-tab work; a first-visit chunk warm. Not a perf win after the first open. | UX change; check drag handlers still win over link clicks. |
| 7 | **Reuse the ledger's virtualization recipe** for the transcript (anchorTo end, measured rows). | Bounds DOM and render cost by viewport, not transcript size. | High: find-in-page, scroll anchoring, the tail-follow rule and stored positions → own design. |

Two research notes worth carrying into the design:

- **React Router 8** exposes `clientLoader`/`shouldRevalidate`/`HydrateFallback`/`prefetch` for
  exactly these seams; this app uses none of them because its data deliberately bypasses the
  router. The router is not the cost — the cost is what the route mounts after the router settles.
- **React Compiler** (stable since 1.0) would remove hand-written memo for rows, but it memoizes
  on prop identity, so it cannot help while every frame hands every component new objects. Options
  1-4 are prerequisites, not alternatives.

## 8. What to measure next (perf lane stages)

`scripts/perf.ts` prices host stages only. These four stages would make this report gateable:

1. **Route settle**: click a session in a fixture roster, record path change → first transcript
   paint, cold vs warm, at 1k/3k/6k entries. (Live today: 631 ms cold, 90-207 ms warm long tasks.)
2. **Streaming commit**: 10 s of frames at 440/2k/5k rows, report long tasks and blocked-time
   share. (Live today: 50 tasks / 3.2 s / 32 % at 447 rows.)
3. **Rail**: N sessions (100/1k/5k) with a status write per second, report rail render count and
   long tasks. (Pure derivation today: 0.7 ms at 5k.)
4. **Hidden pane**: with Trajectory visited, stream frames and report `trajectoryRecords` calls
   per commit and the pane's render time.

## 9. References

- React Router framework mode: `shouldRevalidate`, `HydrateFallback`, `prefetch` —
  https://reactrouter.com/start/framework/route-module · https://reactrouter.com/api/components/Link
- React `memo` / custom comparison — https://react.dev/reference/react/memo
- `useSyncExternalStore` and selector subscriptions — https://react.dev/reference/react/useSyncExternalStore
- TanStack Virtual (chat recipe with `anchorTo`/`followOnAppend`/dynamic measurement) —
  https://tanstack.com/virtual/latest/docs/api/virtualizer
- `content-visibility` caveats (find-in-page, scroll anchoring) —
  https://developer.mozilla.org/en-US/docs/Web/CSS/content-visibility
- React Compiler — https://react.dev/learn/react-compiler