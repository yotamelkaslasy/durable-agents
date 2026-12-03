# routes — the app's route modules

## Overview
The app's non-dashboard route modules and the one route table: `routes.ts` declares every address,
`home.tsx` forwards `/` to the chat, and `not-found.tsx` renders the catch-all outside the dashboard
shell.

## Interface
- `routes.ts` — default export, a `RouteConfig`: index `./routes/home.tsx`, `dashboard` with its index/chat/settings children, then the `*` catch-all.
- `home.tsx:HomeRedirect` — default export; `<RedirectTo to="/dashboard/chat" />`.
- `not-found.tsx:NotFoundPage` — default export; 404 copy and a link back to chat.
- Child: [./dashboard/README.md](./dashboard/README.md).

## Invariants
- `routes.ts` is the one address vocabulary; a new page is a route module named there (`routes.ts`).
- The catch-all is the last entry and renders outside the dashboard shell on purpose (`routes.ts`, `not-found.tsx:NotFoundPage`).
- `/` owns no screen; it forwards with a replace, so Back never bounces through the redirect again (`home.tsx:HomeRedirect`, `apps/web/app/components/redirect-to.tsx:RedirectTo`).

## Side Effects
- `/` fires one client-side replace navigation to `/dashboard/chat` (`home.tsx:HomeRedirect`).

## Verification
- Run: `pnpm --filter @durable-agents/web test`
