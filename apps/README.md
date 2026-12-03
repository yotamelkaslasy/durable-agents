# apps

## Overview

The two deployable workspace members of the monorepo: the Node host that owns the data directory and the browser app that renders it. Neither is a library — both are private packages run through their own scripts — and they are the only members that bind a socket or ship a runnable entry point. Everything under [../packages/](../packages/README.md) is composed by one of them. The dependency direction holds: the host and the page import the packages, and no package imports either app.

## Subdirectories & Boundaries

- [backend](./backend/README.md) — `@durable-agents/backend`, the Node host: data directory and session store owner, pi-durable harness composition, the model-facing tool surface, telemetry, operator CLIs and the Chord WebSocket gateway. Its code contract is [backend/src/README.md](./backend/src/README.md).
- [web](./web/README.md) — `@durable-agents/web`, the React Router framework-mode page: the dashboard, session and settings surfaces, and the browser's one Chord connection. Its code contract is [web/app/README.md](./web/app/README.md).

The two apps share only committed facts: the page learns everything from the host over the localhost Chord socket, and nothing in `apps/backend` imports `apps/web` or any client package.
