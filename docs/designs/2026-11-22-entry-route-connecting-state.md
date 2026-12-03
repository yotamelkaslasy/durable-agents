# Entry route: a server redirect before hydration

Status: draft
Date: 2026-11-22
Author: Yotam Elkaslasy

Tracking: [issue #108](https://github.com/yotamelkaslasy/durable-agents/issues)

## Overview

Decide how `/` answers a document request while the host starts. The recorded diagnosis (2026-11-22,
issue #108 comment 705; `.scratch/issue-108-diagnosis.md`, gitignored) clears the transport: the 15 s
deadline and retry policy are fine, and the blank page is the entry route, which renders `null`
(`apps/web/app/components/redirect-to.tsx:14`) and redirects only after hydration (`:11-12`). The
candidates are **(A)** a server-side entry redirect to `/dashboard/chat` and **(B)** a static SSR
connecting shell at `/` that hands off once connected. This draft recommends A; no implementation is
authorized until `/egm-review` and the user's approval.

## The Problem

The diagnosis recorded `curl /` returning 3,478 B with empty body text, while `curl /dashboard/chat`
returned 24,449 B containing "Reconnecting..." and "Loading sessions"; headless Chrome was `ready` but
at `path=/`, `frame=false`, `text=""` at t+0/150/500/1500 ms and had navigated only by t+3000 ms.

The connecting surface already exists on the dashboard: the layout renders `HostHealthBanner` +
`SiteHeader` + `Outlet` (`apps/web/app/routes/dashboard/route.tsx:116-128`), the rail draws its
skeleton while `!listed || !workspacesListed`
(`apps/web/app/features/ai/ui/chat-session-list.tsx:535-543`), and the shell shows "Reconnecting..."
(`apps/web/app/components/layout/connection-status.tsx:14-20`, `:77-83`). The chat index spins until
both feeds hydrate (`apps/web/app/routes/dashboard/chat/index.tsx:124-129`) and then replaces to the
newest session (`:71-76`). None of it is reachable from `/` before hydration.

The transport needs no help: `ReadinessTimeoutError` is retryable
(`packages/client-connection/src/connect.ts:32-37`), the 15 s deadline only closes and rejects
(`:19-20`, `:98-105`), and every non-terminal open failure schedules a backoff retry
(`packages/client-connection/src/recovery.ts:14-16`, `:186-191`). The diagnosis's refused-socket
experiment attached 123 ms after the port opened, and the gateway binds only after the host generation
opens (`apps/backend/src/main.ts:108`, `:189`), so a refused socket is the normal pre-ready case.

## Goals and Non-Goals

A reader opening `/` should get the dashboard's existing connecting surface before hydration, without
leaving `/` in history or touching deep links. This draft adds no second screen, duplicated chrome or
client state, and keeps the 15 s deadline, the terminal set, the backoff, the `LocalLink`
lifecycle, the rail skeleton, connection row or chat hero copy. `/dashboard` (the index) stays a client
replace because it already paints the shell (`apps/web/app/routes/dashboard/index.tsx`); the
runtime-grant dead-end the diagnosis noticed but did not observe
(`packages/client-connection/src/connect.ts:175-183`; unverified) is separate. Waiting for
instant-startup P1 is not this fix: P1 is not approved
(`docs/designs/2026-11-20-instant-startup.md:13`, `:19-21`) and the blank happened on an empty 104 KB store.

## Options

### A — Server-side entry redirect

`apps/web/app/routes/home.tsx` exports a loader returning `redirect("/dashboard/chat")` (302 Found).
React Router runs it for the document request before rendering, so the response is the redirect and no
HTML; the next request is `/dashboard/chat`, whose SSR already carries the shell (the diagnosis's
24,449 B body). A client navigation to `/` runs the same loader and replaces to chat. The
`HomeRedirect` component leaves the entry; `redirect-to.tsx` stays because `/dashboard` uses it.

### B — Static SSR connecting shell at `/`

`home.tsx` renders a connecting screen — a minimal splash or a copy of the dashboard chrome — and a
client effect watches the connection phase, then replaces to `/dashboard/chat`. It paints immediately,
but the handoff still needs hydration and the socket, so a late bundle leaves an inert splash. A
minimal shell flashes a different surface before the chrome; a chrome-shaped shell duplicates
`AppFrame`/`AppSidebar`/`SiteHeader` and the dashboard loader's cookie first paint
(`apps/web/app/routes/dashboard/route.tsx:62-77`) as a second hydration surface. It also needs its own
live region, focus handoff and reduced-motion answer for a state the dashboard already renders.

### Comparison

| Constraint | A — server redirect | B — connecting shell |
| --- | --- | --- |
| First paint at `/` | Dashboard shell from the 302 target's SSR | A new splash, or duplicate chrome |
| Host slow or refused | Rail + "Reconnecting..." + full navigation | Splash only; no rail, settings or session list |
| Hydration risk | None added; no new markup or state | New client state and a second shell/handoff |
| Back / URL / deep links | `/` absent from history; replaces land on the real address; links untouched | Same replace chain, one more client hop; links untouched |
| Accessibility | Existing names: "Loading sessions" (`chat-session-list.tsx:536`), "Reconnecting, reconnect now" (`connection-status.tsx:16`, `:77-83`); a document load adds no focus move or motion | New status/live region, focus and motion decisions |
| SSR dependency | Needs `ssr: true` (`apps/web/react-router.config.ts:7`); becomes today's post-hydration redirect if SSR is off | Works in SPA mode, at the cost of the inert splash |

The diagnosis's numbers are the constraint: ~3 s of blank at `/` versus a dashboard document that
already carries the connecting copy. A needs one loader assertion to prove; B needs shell SSR and
handoff tests. A removes the blank without inventing a screen; B invents one and still waits for the
same hydration.

## Recommendation

**Option A.** A reader opening the configured GUI URL should get the dashboard's first document, not an
empty entry document. B is the fallback if SSR is ever disabled, not the primary answer.

**Server.** `home.tsx` becomes a loader-only route:

```ts
import { redirect, type LoaderFunctionArgs } from "react-router";

/** The root address opens the chat; the answer is a server redirect. */
export function loader(_args: LoaderFunctionArgs) {
  return redirect("/dashboard/chat");
}
```

The helper returns a `Response` with status 302 and `Location: /dashboard/chat`; React Router turns a
loader redirect on a document request into that HTTP response. 302 is the conventional temporary
answer for the GET entry. The route still owns no screen (`apps/web/app/routes/README.md`).

**Client.** Nothing new: no component, effect, store or connection call.

**Untouched.** `redirect-to.tsx` (still used by `/dashboard`), `routes.ts`, `react-router.config.ts`,
the dashboard layout, rail, chat index, connection UI, `connect.ts`, `recovery.ts`, `main.ts`, and the
Chord handshake and runtime-generation flow.

**Contract note.** Nothing on the Chord wire changes and no `packages/contracts` shape changes. The
only external change is the HTTP answer for `/`: a 200 document whose body text is empty becomes a
302 with `Location: /dashboard/chat`. `/dashboard/chat` and `/dashboard/chat/<id>` responses are unchanged.

## Acceptance Criteria

- A document GET of `/` answers 302 with `Location: /dashboard/chat` and no HTML body; it needs no
  client JavaScript and no hydration.
- The dashboard document paints the existing connecting surface: "Reconnecting...", "Loading
  sessions", and the rail skeleton. The copy is today's; this design does not change it.
- A client navigation to `/` replaces to `/dashboard/chat`; Back from a fresh entry leaves the app;
  deep links, deadlines, backoff and link lifecycle are unchanged and their focused tests pass.
- `pnpm run verify-designs`, `pnpm run verify-md-links` and the web suite pass; the routes README's `/`
  invariant and side-effect lines move to the loader in the implementing change.

## Verification Plan

**Smallest proving test.** A new `apps/web/app/routes/home.test.tsx`, beside the existing route tests,
imports `loader` from `home.tsx`, invokes it with a request for `/`, and asserts
`response.status === 302` and `response.headers.get("Location") === "/dashboard/chat"`. It fails today
because `home.tsx` exports no loader; today's `/` body is the empty body the diagnosis recorded. The
web suite is jsdom route tests with the React Router Vite plugin disabled
(`apps/web/vite.config.ts:7-12`), so this assertion is the smallest seam; no HTTP harness exists.

**HTTP proof (manual, no committed harness).** Build and serve, then
`curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' http://127.0.0.1:3000/` must print
`302 http://127.0.0.1:3000/dashboard/chat`; no web-server lane exists to commit it.

**Focused gate.** `pnpm --filter @durable-agents/web test` (the routes tier's documented command) for
the loader test and existing route tests; the design-doc gates above for this file and SITEMAP.

## Open Questions

1. **302 or 307?** Recommend 302 for the GET-only entry. Is any bookmark/caching expectation attached
   to `/` that wants 307/308?
2. **Should `/dashboard` get the same server redirect?** Recommend no: it already paints the shell and
   a wider change adds test surface for no observed defect.
3. **Is the existing chat hero copy acceptable during startup?** Before the runtime is ready the page
   shows "Host runtime unavailable" (`apps/web/app/routes/dashboard/chat/index.tsx:154-155`). Accept it
   here, or change the pre-runtime placeholder in the same change?
4. **If SSR is turned off**, is B the committed fallback with its own design, or a fallback only while
   `ssr: true` stays the supported mode? Is the loader test enough, or should the curl proof join CI?

## Risks and Mitigations

- **SSR is disabled later.** The loader then runs after hydration and the blank paint returns.
  Mitigation: `react-router.config.ts:7` keeps SSR on; Q4 names B as the fallback.
- **The reader sees the chat hero's "Host runtime unavailable" while waiting.** It is the dashboard's
  existing pre-runtime copy, visible earlier but not created here. Mitigation: Q3 decides.
- **The test could pass while the HTTP answer regresses** if someone replaces the loader with a
  component. Mitigation: acceptance criteria and the curl proof name the HTTP answer.
