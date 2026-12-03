# Daily brief — Durable Agents — 2026-11-20

Unattended, no questions. Scope: last 24 hours, primary checkout + `.agents/worktrees/wt-cd9f3d43`, local Gitea only.

## Needs my follow-up

- **Primary checkout has uncommitted changes** — `apps/web/app/features/ai/ui/` (7 modified: chat-session-list, chat-session-row, chat-session-status + tests/css; 2 untracked: session-schedule-facts.ts/.test.ts). Nothing is staged, stashed, or pushed. No divergence vs `origin/main` (both at `f278b334`). Decide whether to commit, stash, or leave as-is.
- **Worktree `wt-cd9f3d43` has uncommitted changes** — 27 modified + 9 untracked files, mostly `apps/backend/src/`, `packages/host-storage/src/`, `scripts/`, and `docs/designs/2026-11-19-startup-replay.md` + its review resolution. Branch tip `dadc4494` ("small css fixes") is an ancestor of `main` — nothing unique or unpushed here. Decide whether to commit/discard these changes or fold the worktree back in.
- **Startup replay design approved, STORE-1 ready for P1** — `docs/designs/2026-11-19-startup-replay.md` is now `Status: approved` (user approved 2026-11-19; resolution recorded in `.../reviews/2026-11-19-startup-replay/01/resolution.md`). Roadmap `STORE-1` is `ready` for P1 but feasibility/fault/timing gates and explicit lifecycle-result acceptance remain mandatory. No implementation started yet.
- **Full `pnpm verify` is red on an unrelated idle-badge assertion** — per the resolution doc (verification attempt `job-05b5979a-31`): `apps/web/app/features/ai/ui/chat-session-status.test.tsx:115` expected zero children, got one; 887 passed / 1 failed web tests. This predates/overlaps the uncommitted primary-checkout edits in that same area. Investigate before any commit.
- **Roadmap `needs decision` items (pre-existing, not new in 24h)** — PERF-2-C05-A1/A2/A3, D9, HERM-2, EGM-2, EGM-3, IM-1, IM-2, SETTINGS-PAGE-1. None moved in the last 24 hours; none await a decision from this brief alone.

## Do first today (at most three, ranked)

1. Look at the failing idle-badge test `chat-session-status.test.tsx:115` against the uncommitted primary-checkout edits in `apps/web/app/features/ai/ui/` — decide whether the edits fix it or conflict with it.
2. Review the worktree `wt-cd9f3d43` uncommitted diff (esp. `docs/designs/2026-11-19-startup-replay.md` resolution + host-storage changes) and decide commit vs discard vs fold back into `main`.
3. If the verify gate is green after (1), commit the primary-checkout `apps/web/app/features/ai/ui/` changes on `main`.

## Everything else

- **Commits (primary checkout, last 24h):** ~25 commits on 2026-11-19 by Yotam Elkaslasy — idle-mark fix, Gitea work-tracking cutover merge (#178/#179/#180/#181), small CSS fixes, replay-engine port + memory adapter (STORE-1 P1). None on 2026-11-20 yet.
- **Worktree commits (last 24h):** same set plus `wt-cd9f3d43`-local "small css fixes" (`dadc4494`) — already ancestor of `main`, nothing unique.
- **Gitea PRs:** `pr list --state open` returned `[]` — no open PRs, nothing awaiting review or merge. Gitea instance reachable (v28.1.0, http://localhost:3000).
- **Roadmap/design movement in 24h:** `docs/designs/2026-11-19-startup-replay.md` moved to `Status: approved`; its cycle-01 review resolution recorded. No other design changed status in the last 24h. `docs/roadmap.md` now lives only in the worktree (not the primary checkout).
- **Uncommitted files in primary:** all 9 are AI chat session UI files — routine, no secrets touched, no `apps/backend/.env` read.
- **Stash:** empty. **Branches:** no divergence vs `origin/main`; worktree branch has no upstream and adds nothing unique.

## Quiet

- No new open PRs, no new `needs decision` roadmap items in the last 24 hours, no new failing CI beyond the pre-existing idle-badge assertion, no theme-token or new-dependency items surfaced in the last 24 hours.
