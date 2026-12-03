---
name: react-conventions
description: "Use when adding, reviewing, or refactoring React Router framework-mode pages, feature UI, components, hooks, styles, or tests in durable-agents. Covers this repo's ownership, data seam, component, state, hydration, styling, testing, naming, and import rules. Complements the react-router skill, which owns Router mechanics; it does not repeat them. Triggers on: feature UI, component, hook, CSS module, client store, hydration, app routes, react-conventions."
---

# React conventions (durable-agents)

This repo is a React Router 8 **framework-mode** app whose data is a Chord live client, not route
loaders. Read `AGENTS.md` and `.agents/skills/react-router/SKILL.md` first; use the installed docs
under `node_modules/react-router/docs/` for Router questions. This skill owns what the Router skill
does not: this tree's layout, ownership and review rules.

## 1. Where code lives

| Path | Owns |
| --- | --- |
| `app/routes.ts` | The route table; one entry per route module |
| `app/routes/dashboard/*` | Route components and their CSS Modules |
| `app/features/<feature>/ui` | Feature components and co-located tests |
| `app/features/<feature>/hooks`, `utils`, `workspaces` | Feature logic, pure helpers and derivations; a renderer that composes app-owned seats |
| `app/components/layout/*` | Frame, sidebar, nav, site header — app-owned shell |
| `app/components/*.tsx` | Cross-feature app components (theme page, confirmation dialog, spinners) |
| `packages/client-store/src` | Client UI stores: the typed zustand store factory, the browser-storage seam, and the stores whose only dependency is the factory plus contracts |
| `packages/client-chat/src` | Conversation surface UI (transcript rows, composer, input takeover), the composer-draft and question-draft stores, and the Chat target |
| `packages/client-trajectory/src` | Trajectory surface UI and the Trajectory target |
| `packages/client-conversation/src` | Conversation target Definition/registry, provider/hooks and the header tabs |
| `packages/client-ui-slots/src` | React-free typed slot registry (single/list/keyed, root/session) |
| `packages/client-transcript/src` | The transcript derivation and render model: layout items/process groups/Turn folds, process activity, command rows, the derived-layout cache, and the trajectory records/ledger/timeline |
| `packages/client-tools/src` | Tool-row models and cards that read contract tool facts: variant/status/format/detail views, file-result readers, `ToolCallBody`, the run-state vocabulary and its announcement, the detail card, and the code highlighter |
| `packages/<feature>/src` (e.g. `client-chat`) | A feature-bound store lives beside its feature, not in the page |
| `packages/ui-primitives/src` | Shared controls and visual blocks; consumed from source |
| `packages/contracts/src` | Wire names, schemas, Chord contracts |
| `packages/ui-theme/src` | Tokens and theme sheets only; no React |

Import direction is enforced: `apps/web` must not import the backend, packages must not import apps,
`ui-theme` must not import React (`vite.config.ts:55-143`). Do not add a rule the lint config does not
enforce without asking.

## 2. Route shape

- A route module exports a default component; named exports exist only where the route's parts are
  tested in isolation (`routes/dashboard/route.tsx:18,44`, `routes/dashboard/chat/$sessionId.tsx:42,325`).
- No `loader`/`action`/`clientLoader` for data: data arrives from the Chord client. If a route needs
  server data, that is a host fact on the wire, not a loader. The one exception is the server-readable
  **cookie mirror** for first paint (§5): `routes/dashboard/route.tsx` and `root.tsx` export loaders
  that read only the theme/rail/frame/tree cookies.
- Redirects are mount effects through `components/redirect-to.tsx:9-14`; keep one pattern.
- Document titles go through `components/layout/document-title.tsx`; the header/browser title derive
  from the same view fact (`components/layout/session-title.ts`).
- There is no per-route ErrorBoundary yet; the root boundary is `app/root.tsx:74-99`. Do not invent a
  second boundary without a plan.

## 3. The data seam

- Only `packages/client-connection` opens the Chord WebSocket and imports the Chord client; only
  `app/client.tsx` calls the connection package, and everything else consumes `useClient()` and the
  `SessionCall` result (`client.tsx:13-34`). `app/seam.test.ts` guards this across the app and
  `packages/client-*`.
- A method call goes through `callSession` and renders `ok` / `skipped` / `failed`; "skipped" and
  "failed" have visible absent/failed states, never invented data.
- Components render what the view carries. A fact without a producer renders its absent state and is
  recorded as a residual in the owning design (`chat-turn-usage.tsx:14-15,25-40`).
- Wire facts land in `packages/contracts` first, then the host produces them; no page-side fixtures.
- Client derivations and feature surfaces live in packages, not in the page: transcript rows/turns come
  from `@durable-agents/client-transcript`, the tool-row models/cards from
  `@durable-agents/client-tools`, and the conversation/trajectory renderers from
  `@durable-agents/client-chat`/`@durable-agents/client-trajectory`. A module that needs the router
  or the app shell (session rail, header, changes, jobs) stays in the app; the app imports the
  packages and never the reverse.
- Never open `~/.durable-agents` or read provider keys from the web app.

## 4. State and effects

- Derive, don't store: transcript rows/turns come from `@durable-agents/client-transcript` (`packages/client-transcript/src/rows.ts`, `layout.ts`);
  do not mirror derived lists in state.
- Effects are for external systems (socket, subscriptions, observers, store sync). UI state is local
  until a route or provider must own it.
- Prefer the adjust-state-during-render pattern over an effect that immediately re-renders when a prop
  changes (`routes/dashboard/chat/$sessionId.tsx:69-74`, `components/layout/app-frame.tsx:215-218`).
- UI state is local until a route, provider or another component must own it; new shared or persisted
  UI state is an app store (below). A persisted preference that must be right on the first paint is
  the exception: plain component state seeded from the route loader's cookie value, with the change
  writing both the `localStorage` record and the cookie mirror (the tree's
  `components/layout/tree-first-paint.ts`; §5). Never a module-level mutable singleton and never a
  hand-rolled `useSyncExternalStore` snapshot for a preference that survives a reload.
- Client UI state that outlives one component lives in a typed zustand store under
  `packages/client-store/src` (or beside its feature package when it imports that feature's model;
  the composer-draft and question-draft stores are `packages/client-chat/src/composer-drafts-store.ts`
  and `packages/client-chat/src/question-drafts-store.ts`), created through
  `createAppStore(name, initializer)` (`packages/client-store/src/create-app-store.ts`): field
  selectors for reads, actions on the store for writes (`useXStore.getState()` for non-React
  callers). No second store library, no `persist` middleware, no `immer` middleware.
- Browser-persisted store state goes through `packages/client-store/src/store-storage.ts` and nowhere else: JSON per
  key, legacy `{ state }` envelopes tolerated, and guarded helpers (`readStoredJson`,
  `writeStoredJson`, `removeStoredKey`, `storedKeysWithPrefix`, `removeStoredKeys`) so no store touches
  `localStorage` itself. `persistOnChange(store, key, snapshot, isEmpty?)` covers a fixed key; the
  drafts store calls the helpers directly because it owns one key per session. Hydrate in an effect
  behind `hasHydrated` — never at module load, or the client's first render differs from the server's
  tree.
- A store never mirrors server state. `SessionView`/`Directory` stay Chord data; a user preference
  that must survive reload is storage, and a fact the host owns stays on the wire.
- A browser-only preference that only affects layout after hydration — the transcript width — is
  read in a `useLayoutEffect`, never during render; the root loader's `chat_width_paint` cookie mirror
  covers the pre-hydration frame and `Layout` renders `--chat-user-width` on `<html>` (no script).
  Migrate a pre-mirror `localStorage` record once, in a layout effect, and only when the loader
  reports `source: "default"`; after that a change writes the record plus the cookie mirror.
- Long-lived subscriptions return their own cleanup (`client.tsx:55-80`, `host.ts` feeds stay behind
  their release path).

## 5. SSR and hydration

- `ssr: true` (`react-router.config.ts:7`); a route module is rendered on the server too. Do not read
  `localStorage`, `window` or other browser globals during render.
- A browser-persisted preference that changes the first paint gets a server-readable **cookie
  mirror** read by the route loader; the `localStorage` record stays the component's own. The rail
  (`components/layout/right-rail-tabs.ts`), the frame (`components/layout/sidebar-first-paint.ts`)
  and the sidebar tree (`components/layout/tree-first-paint.ts`: `folders_closed`,
  `archived_filter`, `view_options`, threaded `DashboardLayout` → `AppSidebar` → `NavMain` →
  `ChatSessionList`) are the shipped examples. The component seeds plain state from the loader
  value and a change writes the record and the mirror; an optional prop keeps isolated tests on the
  defaults.
- The document's theme attributes are the same rule: a root-loader **cookie mirror** (`theme_paint`/
  `glass_paint` in `app/theme.ts`) gives the SSR render the stored flavour, and `root.tsx` is the only
  `<html>` writer, so the server and hydration renders match and the first frame is styled. No
  pre-hydration theme script.
- A preference with no SSR markup of its own is read in `useLayoutEffect` and applied as a CSS
  variable after hydration: the transcript width's stored record is the shipped example
  (`packages/client-chat/src/ui/chat-width-handles.tsx`). The pre-hydration frame comes from the root
  loader's cookie mirror rendered on `<html>` (2026-10-25), never from a script. No component reads
  storage during render.
- The first-paint seam is tested where it lives: the loader parser and writer round-trip, invalid
  and oversized cookie values falling back to the `default` source, the one-time
  `default`-source migration from the old `localStorage` keys (including the archived filter's
  legacy boolean), and the component's initial render from the loader value. The width seam is tested
  by the codec/store unit tests plus a server render that never touches `localStorage`.
- jsdom stubs live in `vitest.setup.ts:14-33`; add a stub only for a browser API the honest component
  needs, never to make a worse component testable.

## 6. Components

- One job per file; the file name says the job (`chat-session-list.tsx`,
  `packages/client-chat/src/ui/chat-turn-usage.tsx`, `confirmation-dialog.tsx`).
- Props: `undefined` means absent, not zero/empty/default. Optional view fields stay optional all the
  way down.
- A shell seat is a typed prop or a render prop owned by the layout that renders it
  (`components/layout/app-frame.tsx` `RightbarSlot`; session chrome). The layout is the owner; use it
  before growing an unrelated prop list. A cross-package contribution uses the typed registry in
  `@durable-agents/client-ui-slots` (`declare` once, then `single`/`list`/`keyed` entries in order).
- A conversation view is a `ConversationTarget` registered in `@durable-agents/client-conversation`
  (id, label, order, layout, `Pane`), not a branch inside `ChatPanel`. The app's `ConversationSeat`
  owns the roster and the stored preference; the header strip and the panel read the same provider.
  Placement of a new fact, including a view field, is
  [docs/architecture.md](../../../docs/architecture.md), not a second rule here.
- No component fetches; no component owns a fixture. Data comes from props/context
  (`components/layout/session-title.ts`, `packages/client-chat/src/ui/chat-panel.tsx`).
- Accessibility is not optional: menus and popups keep the existing trigger semantics
  (`packages/client-chat/src/hooks/use-chat-trigger-menu.ts`), a row's run state carries a label
  (`chat-tool-call-status-dot.tsx`), dialogs use the AlertDialog/Dialog primitives, and a new interactive
  surface gets a keyboard path and an `aria-label`.
- When the reference has the component a ported surface needs, port its structure and branches; do not
  invent a substitute. The reference is the source for imported components, not the product spec
  (`AGENTS.md` Rules).

## 7. Styling

- CSS Modules beside the component; global CSS only in `app/styles/` (preflight, app classes).
- Tokens only: colours, radii, spacing, shadows and widths come from `packages/ui-theme` as `--da-*`
  (and `--dc-*` only inside tests / ported sheets). No literal colours, rgb/hsl, z-indexes or px
  one-offs; `apps/web/app/sheets.test.ts` (which also scans `packages/client-*`) and
  `packages/ui-primitives/src/primitives.sheets.test.ts` guard the sheets.
- Theme switching is token-level; never branch layout on the active flavour.
- Glass/reduced-transparency behaviour is in the theme sheet; components do not re-implement it.
- Sizes/measurements for a ported surface match the imported sheet; deviations go in the note.

## 8. Primitives

- `packages/ui-primitives` is the only home for a shared control; promote before duplicating
  (`packages/ui-primitives/src/index.ts` is the catalog).
- App-level compositions stay in `app/components` (e.g. `confirmation-dialog.tsx` wraps AlertDialog
  with the repo's copy/typed-confirmation rules).
- Consume from source; do not add a build step or dist imports.
- Add a primitive only when two call sites or a port require it; one call site keeps a local component.

## 9. Testing

- Co-located `*.test.tsx`/`*.test.ts` beside the unit; Vitest + jsdom (`apps/web/vite.config.ts:19-23`
  for the app; `packages/client-*/vite.config.ts` for a feature package, named in the root project list).
- Test the user-visible contract (role, label, call result, absent state), not implementation details.
- Chord seams are mocked at `client.tsx` in route tests (the mock provides `subscribeSessionView`, `routes/dashboard/chat/$sessionId.test.tsx`);
  a new host fact is tested through the backend scripted model collection, not a page fixture.
- The backend's real Chord paths are the acceptance surface for a new wire fact; add the host test first
  when the fact is new.
- Do not assert on CSS class names or sheet internals; assert rendered text/roles.

## 10. Naming

- Files and folders kebab-case; React components PascalCase; hooks `use-*.ts` exporting `useX`.
- A module name states its role (`session-label.ts`, `workspace-label.ts`), not its history.
- Wire names are nouns and live in `packages/contracts/src/wire.ts`; do not coin a page-local name for a
  fact the wire owns.

## 11. Import boundaries and dependencies

- Follow the lint seams; do not add a dependency for something the repo or pi 1.3.0 already ships.
- New dependencies need a one-line justification and a top-level decision; the primitives/token
  packages are the default place for UI work.
- No deep import into another feature's internals; expose a module or keep it feature-local.

## 12. File size

- The repo has known large files (e.g. `components/layout/sidebar.tsx` 681 lines,
  `chat-message-list.tsx` 572, `chat-tool-call-row.tsx` 606). New code does not make them larger when a
  small extraction can own the new concern.
- Numeric thresholds and the package/folder layout are **deferred to the layout decision session**; this
  skill does not invent them. Until then, the review question is "does this file have more than one
  job?", not a line count gate.

## 13. Workflow for a web change

1. Read `AGENTS.md`, the `react-router` skill and any design that owns the surface.
2. Decide the wire fact and who produces it; write the contract/host/test before the UI when the fact
   is new.
3. Build the surface from existing primitives and sheets; port the reference component when the surface
   is a port.
4. Add the co-located test and, for a new wire path, the backend test.
5. Run the gates and write/update the owning design for any non-trivial decision.

## 14. Anti-patterns

- A page-side fixture, placeholder row, or control whose only behaviour is to look real.
- Reading localStorage/window during render.
- A second store library, new module-level mutable state outside the store seat, or a component-level
  fetch.
- Hydrating a store at module load instead of in an effect behind `hasHydrated`.
- Raw colours, z-indexes or magic widths instead of `--da-*` tokens.
- Copying a reference file wholesale; porting a component but trimming its branches.
- Growing the hub route `$sessionId.tsx` with another effect/handler instead of a hook module.
