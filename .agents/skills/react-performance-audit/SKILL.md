---
name: react-performance-audit
description: "Use when React UI lags or a route, transcript, rail or hidden pane feels slow: measure render cost, attribute it, then rank fixes."
---

# React render performance: audit and improve

## When to Use

Use when any of these show up:

- The user reports lag, jank, slow switching, or "feels heavy" in a React/React Router web UI.
- You are asked to analyze render performance of a list, chat transcript, table, session rail,
  workspace tree, or a pane that stays mounted while hidden.
- You are asked what to improve in a route/shell (router, navigation, layout re-renders) before any
  code changes are allowed.
- A streamed view (tokens, log lines, live rows) updates many times a second and the main thread is
  busy between updates.

Deliverable: a measurement-backed report with a ranked fix list, not a refactor. The rest of this
skill is the procedure and the pitfalls; `references/measurement-recipes.md` and
`templates/react-render-probe.test.tsx` carry the runnable harnesses.

## Non-negotiables

- **Measure before recommending.** Label every performance claim: *measured* (probe + window),
  *code-confirmed* (file:line mechanism), or *hypothesis*. Never let a hypothesis read as a finding.
- **Separate derivation from render.** Time pure model/layout derivation in Node; time React with a
  Profiler probe. The derivation is usually cheap and the render is not — proving that early stops
  a wrong fix.
- **Bailout floor bounds the win.** Before proposing memoization, measure a commit that skips the
  subtree: render the same element object through a memo wrapper whose props did not move. If that
  floor is ~0 ms, the whole per-commit cost is removable; if it is not, say so.
- **An analysis pass changes no production code.** Throwaway probes live in the repo, run once, then
  get deleted; re-run `git status` afterwards because a parallel session may be editing the tree.
- **Never write into a live user session.** When the browser shows a real agent/chat session,
  measure read-only: no sending messages, no destructive clicks.
- **Restore the UI you touched.** Session, tab, sidebar state and open panes go back as found.
- **Absolute numbers are not the claim.** Dev builds, StrictMode, jsdom (no layout/paint) and a
  shared CPU all inflate results; report ratios and scaling, and name the build that produced them.

## Procedure

1. **Map the render path top to bottom.** Start at the state owner (route state, store,
   subscription) and follow props to the leaf row. Note every place a new object or array is created
   (`paneProps = { … }`, `entries.flatMap(...)`, a closure per row) and every `memo(` — grep, do not
   assume. The number of memo boundaries is usually far smaller than the number of row components.
2. **Check identity discipline in the data.** If rows are decoded fresh (JSON over a socket) on every
   frame, identity `memo` can never hit and `useMemo` keyed on that array never reuses; only
   value/signature comparators or a frozen prefix change the cost. Confirm how the store hands the
   list out (new array per update vs structural sharing).
3. **Time the derivation in Node.** Put the probe inside the owning app or package (workspace
   package specifiers do not resolve from a root `scripts/` file), import the pure functions, and
   report per-input-size medians.
4. **Time React with an isolated probe.** Copy `templates/react-render-probe.test.tsx`: mount at
   several sizes, then commit a change that only grows the last row (what a streamed update does),
   reporting mount render, per-commit render, DOM node count and the bailout floor. Run it with
   `vp test <path>`.
5. **Measure live in a browser.** Streaming is when the cost shows; an idle page looks healthy.
   Collect long tasks and commit cadence under a real stream, then measure each interaction
   separately (route change, pane open, list expansion) and time cold opens apart from warm switches.
6. **Write the report** in the shape below. A working audit goes under `.scratch/perf/<slug>.md`
   (gitignored). A durable record goes under `docs/<slug>.md`, is added to `docs/README.md`, and
   passes `vpx scripts/verify-docs-index.ts`. Deliver it with the host's `present` tool when the
   session installs one; otherwise give the absolute path. Offer to land it as a design record or a Gitea issue instead of starting edits.

## Pitfalls that cost time

- **Use the component-test entry point for a JSX probe.** `vp test <path>` runs a Vitest project
  with the jsdom environment; `vpx --test <file>` runs a node:test file without that project
  config, and `vpx <file>` runs a plain TS script, so CSS-module imports crash and jsdom never
  applies. The full gate remains `vp run test` or `pnpm verify`.
- **Put a `<Profiler>` around every `render()` and every `rerender()`.** Miss it on the rerender and
  `actualDuration` stays 0 — the commit looks free. Symptom: `render=0.0` beside a large wall time.
- **Verify the probe's own metric math before quoting it.** A probe that sums mount + update and
  prints it as "per commit" produces a number true for nothing.
- **Sample medians of ≥5 and reset module-level caches** (a derivation memo slot, a disclosure store)
  between mounts, or the second size measures the first size's cache.
- **Per-row work hides in unconditional calls.** Look for a special-case helper invoked for every
  row: a global scan for a previous call, a `JSON.parse` of the row's payload, a formatter run in
  render. One row kind can cost 2x another purely from that.
- **Collapsed is not cheap.** A disclosure with find-in-page support (`findable`) keeps its body
  mounted, so visually hidden rows still render and still pay.
- **Hidden panes still render.** A visited pane under `aria-hidden`/`inert` receives new props each
  frame and re-derives its model whenever its memo key is the frame array identity.
- **Layout effects on the frame array**: `querySelectorAll` + `getBoundingClientRect` per commit is a
  forced reflow per frame, and `scrollTop = scrollHeight` is a forced layout read+write. Attribute
  these separately from React render so the fix lands in the right layer.
- **Per-frame fresh objects defeat `React.memo`, `useMemo` and the React Compiler.** The compiler
  memoizes on prop identity; it cannot help while every frame hands every component new objects.
- **Live browser: use a read-only driver.** In Hermes, raw CDP `Runtime.evaluate` and navigation
  helpers are refused on private/localhost URLs; drive the page through the local-browser exec path
  (`js(...)`), and build a navigate URL from `location.origin` inside the page when you must move
  in-page. In another harness, use Playwright or CDP with the same read-only rule.
- **rAF frame gaps need a visible, focused tab.** A background tab records zero gaps — bring the tab
  to front before timing frames.
- **Disconnect `PerformanceObserver`s and reset their buffers per probe**, or late long tasks leak
  into earlier records and every probe "measures" the same spike.
- **Never click by hardcoded coordinates.** Opening a popover, expanding a sidebar or a route change
  moves everything; resolve the element's rect immediately before the click, or call
  `element.click()` on it.
- **Time a cold open apart from a warm switch.** The first open of a heavy view pays a host/network
  round trip plus a full mount; a warm one pays the mount only. Mixing them hides the real budget.

## Report shape

A markdown file under `.scratch/perf/<slug>.md` (working audit) or `docs/<slug>.md` (durable
record), plus a short in-chat summary with the headline table. Index a durable record in
`docs/README.md`. Sections:

1. **Method + caveats** — what was measured, in which build, what was not measured.
2. **Measurement table** — input size vs cost, with DOM node counts.
3. **What is already good** — name existing optimizations so the fix list does not regress them.
4. **Findings, ranked** — each with `path:line` evidence and a measured / code-confirmed / hypothesis
   label.
5. **Options table** — change / expected effect / risk / gate (local fix vs design decision vs
   dependency change).
6. **What to measure next** — the stages that would make the report gateable in the project's own
   perf lane.
7. **References** — official docs for each technique proposed.

Recommend only what the measurement supports, and keep "needs its own design" options visibly
separate from local fixes.

Examples in this repository: `docs/session-ui-react-performance.md` and
`docs/transcript-react-performance.md` (both analysis-only records).

## Support files

- `references/measurement-recipes.md` — live-browser harness (long tasks, commit cadence, interaction
  recorder, cold-vs-warm timeline), the pure-derivation bench recipe, and the render fan-out reading
  heuristics.
- `templates/react-render-probe.test.tsx` — ready-to-copy jsdom probe: sizes loop, streamed commit,
  render attribution, bailout floor.
