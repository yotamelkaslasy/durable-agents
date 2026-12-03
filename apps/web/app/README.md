# app — the React Router application

## Overview
The app's root: the client hydration entry, the document shell with the app-wide providers, the route
table, the theme and first-paint stores, and the feature/component directories beneath it. The host is
reached only through `client.tsx`'s one Chord provider; under SSR the document shell and the two
first-paint loaders also run on the server (`root.tsx:loader`).

## Interface
- `entry.client.tsx` — hydrates `HydratedRouter` into `document` inside `StrictMode` and `startTransition`.
- `root.tsx:Layout` renders `<html>` with the resolved theme/glass attributes and the saved content width; `root.tsx:loader` returns `RootFirstPaint`; `root.tsx:App` wraps `Outlet` in `TooltipProvider`/`ClientProvider` plus `ThemedToaster`; `root.tsx:ErrorBoundary` and `meta` complete the shell.
- `client.tsx:ClientProvider` and `client.tsx:useClient` expose `ClientValue`: the `LocalClient` link, process health/generation/readiness and explicit Recover, the session/workspace/schedule feeds, guarded runtime operations, and the connection phase/failure.
- `theme.ts` owns the theme/glass/system-dark stores and the `theme_paint`/`glass_paint` first-paint mirrors.
- `routes.ts` is the route table; children: [./components/README.md](./components/README.md), [./lib/README.md](./lib/README.md), [./routes/README.md](./routes/README.md). The feature directories have their own contracts: [./features/ai/README.md](./features/ai/README.md) and [./features/settings/README.md](./features/settings/README.md).

## Invariants
- React is the single writer of the `<html>` theme attributes; `theme.ts` never touches `document.documentElement`, and its cookie writes are only the next reload's first-paint hint (`theme.ts` header comment).
- Both first-paint loaders read one serialized value: the server branch reads the request `Cookie` header and the client branch the document's cookie jar, and the values seed `useSyncExternalStore` server snapshots (`root.tsx:loader`, `root.tsx:Layout`, `routes/dashboard/route.tsx:loader`).
- `client.tsx` is the one app module that imports `@durable-agents/client-connection`; every route and feature consumes `useClient()` (`client.tsx` header comment, `seam.test.ts`).
- The catch-all `*` route is last in `routes.ts`, and the root index forwards to the dashboard rather than rendering a screen (`routes.ts`).
- `useClient` throws outside `ClientProvider` (`client.tsx:useClient`).

## Side Effects
- `ClientProvider` opens and reopens the Chord socket through `connectRecovering`, subscribes health and the session/workspace/schedule feeds, and installs `online`/`offline` window listeners; unmount releases subscriptions and closes the owner (`client.tsx:ClientProvider`).
- Runtime actions reject while health is not ready. Schedule snapshots remain visible but non-current until their own frame for the new ready generation; recovery requires an explicit call using the host-issued token. `directoryCurrent` separately requires both session and workspace frames from the live link/generation, so schedule arrival cannot make stale destination facts current. Manual creation and attempt lookup unwrap typed calls without inserting returned tasks; the app re-exports the transport's refusal/conflict/unknown classifier. Unknown persistence and transport failures preserve the frozen attempt.
- Root layout effects persist the resolved `theme_paint`/`glass_paint` cookies and the saved chat-width mirror (`root.tsx:Layout`, `theme.ts:persistThemeFirstPaint`).
- Workspace mutations rethrow the host's cause to the caller; session creation returns `null` and paints the failure on the provider's error line (`client.tsx:ClientProvider`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
