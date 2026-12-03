# Measurement recipes

Depth for `react-performance-audit`. Each recipe states what it proves and what it cannot.

## 1. Pure derivation bench (Node, no React)

Proves whether model/layout derivation is a cost at all. Run it before proposing any React fix; it
usually shows the derivation is sub-millisecond while the render is tens of milliseconds.

- Put the file **inside the owning app or package** (e.g. `apps/web/app/.../__probe.ts`) and run it
  from that directory with the project's TS runner (`vpx <path>`). A root-level `scripts/` file
  cannot resolve workspace package specifiers.
- Time a median of 7 runs after one warm-up; report per-input-size rows.
- Reset any module-level memo slot between runs, and time the cache-hit path separately from the
  cold path — a "warm" number that still walks the whole input is the interesting one.

```ts
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}
function time(run: () => void, runs = 7): number {
  run();
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const started = performance.now();
    run();
    samples.push(performance.now() - started);
  }
  return median(samples);
}
```

Report it as: `input size | derivation | cache-hit derivation | related index/scans`.

## 2. React render probe (jsdom + vitest)

Proves per-commit render cost and how it scales, and bounds the win from memoization.

- Copy `templates/react-render-probe.test.tsx`. It reports, per input size: DOM node count, mount
  render, per-commit render (last row grows), per-commit wall, and the bailout floor.
- Two independent probes are worth having: (a) a **mixed** transcript/list, to get the
  cost-per-row, and (b) **one row kind per run**, to see which row type dominates (the expensive
  kind is usually the one doing parse/format work in render, not the longest text).
- The bailout floor is a memo wrapper around the *same element object*:

```tsx
const Frozen = memo(function Frozen({ children }: { children: ReactNode }) {
  return <>{children}</>;
});
const frozen = <Frozen><List entries={entries} /></Frozen>;
view.rerender(frozen);            // warm
const floor = median(timed(() => view.rerender(frozen)));
```

If `floor ≈ 0 ms`, the entire commit cost is the subtree render. If it is a meaningful fraction, the
commit itself (DOM diff of surviving nodes, layout effects, commit hooks) is a floor no memo can
remove — say that in the report.

## 3. Live-browser harness (real app, real stream)

Proves what production-like streaming costs, which jsdom cannot. All snippets run in page context:
in Hermes through the local-browser exec path (`js(...)`); in another harness through the browser
console, CDP, or Playwright.

### 3.1 Install the observers once per page load

```js
window.__probe = { longtasks: [], events: [] };
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) window.__probe.longtasks.push({ t: Math.round(e.startTime), d: Math.round(e.duration) });
}).observe({ type: 'longtask', buffered: true });
new PerformanceObserver((l) => {
  for (const e of l.getEntries()) window.__probe.events.push({ name: e.name, d: Math.round(e.duration) });
}).observe({ type: 'event', durationThreshold: 16, buffered: true });
```

### 3.2 Count React commits (dev builds expose the hook)

```js
window.__commitProbe = { times: [] };
const hook = window.__REACT_DEVTOOLS_GLOBAL_HOOK__;
const original = hook.onCommitFiberRoot;
hook.onCommitFiberRoot = function (...args) {
  window.__commitProbe.times.push(Math.round(performance.now()));
  return original && original.apply(this, args);
};
```

Gaps between commits give the update cadence (a live-streaming view commits at the publisher's
cadence, often ~10/s). Pair it with long-task totals: `commits × cost` is the blocked-time share and
is the number to put at the top of the report.

### 3.3 Interaction recorder

One recorder per interaction, its own observer, disconnected on a timer:

```js
window.__measure = (label, el, windowMs = 1500) => {
  const t0 = performance.now();
  const p = { label, gaps: [], long: [] };
  window.__results[label] = p;
  let last;
  const frame = () => {
    const now = performance.now();
    if (last !== undefined && now - last > 4) p.gaps.push(Math.round(now - last));
    last = now;
    if (now - t0 < windowMs) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const obs = new PerformanceObserver((l) => {
    for (const e of l.getEntries()) if (e.startTime >= t0) p.long.push(Math.round(e.duration));
  });
  obs.observe({ type: 'longtask' });
  setTimeout(() => obs.disconnect(), windowMs + 50);
  el?.click();
};
```

Report per interaction: max frame gap, long-task list, DOM delta. Measure each on a quiet page,
then repeat during a stream if the app allows it — a control that costs 20 ms idle can cost 200 ms
while frames arrive.

### 3.4 Cold vs warm navigation timeline

Sample at rAF and record only changes:

```js
const sample = () => ({
  at: Math.round(performance.now() - t0),
  path: location.pathname,
  rows: document.querySelectorAll('[data-row]').length,
  els: document.querySelectorAll('*').length,
});
```

You want three timestamps: path changed, first row of the new view, and the settled count. The gap
between path and first row is the host/network round trip plus the mount — the number a user feels.
Cold (first open) and warm (revisited) differ by a large factor; report both.

## 4. Reading heuristics

Grep first, then confirm by reading the exact call sites:

- `memo(` / `React.memo` in the client tree — count real boundaries below the route.
- `JSON.parse` inside `.tsx` files — per-row parsing in render.
- a helper that takes the whole collection (`previousTodoInput(allTools, row)`) — per-row global scans.
- `useMemo` / `useEffect` / `useLayoutEffect` whose dep array contains the frame/entries array —
  re-runs every commit by construction.
- `querySelectorAll` + `getBoundingClientRect` in an effect keyed on that array — forced reflow per commit.
- `entries.flatMap`, `entries.map(...)` and `new Map(...)` at the top of a list component — per-commit
  allocation that also breaks downstream memo identity.
- a store/context value written as an object literal in the provider — every consumer re-renders on
  any provider state change.
- per-row loops that scan the whole list (`for entry of entries` inside a per-turn function) — latent
  quadratic; measure at two sizes before calling it small.

## 5. Attribution table to fill in

| layer | number | how |
| --- | --- | --- |
| derivation (pure) | ms at N | Node bench |
| cache-hit derivation | ms at N | Node bench, second call |
| React render per commit | ms at N | Profiler `actualDuration` |
| commit wall per commit | ms at N | `performance.now()` around rerender |
| bailout floor | ms | memo wrapper, same element |
| DOM nodes | count at N | `querySelectorAll('*').length` |
| live long tasks | count / total ms | PerformanceObserver during a stream |
| live commit cadence | p50 gap | devtools hook |
