# features

## Overview

The dashboard feature areas of the page. Each feature owns one surface's state seam, components and subdirectories; both are composed by the route modules under [../routes/](../routes/README.md), which own addresses only. A feature never opens its own Chord connection: the one connection provider is [../client.tsx](../client.tsx), and features consume it through `useClient()` or through structural link types the page's route passes in.

## Subdirectories & Boundaries

- [ai](./ai/README.md) — the chat feature: the conversation target seat, the session page-state hooks, the rail and header UI, the time helpers and the workspace helpers.
- [settings](./settings/README.md) — the settings feature: the one host settings read/write provider, the ordered section catalogue, and the seven section pages under its `ui/`.

- [schedules](./schedules/README.md) — the host-wide schedule catalog, committed task details, and tab-local recoverable manual creation.
