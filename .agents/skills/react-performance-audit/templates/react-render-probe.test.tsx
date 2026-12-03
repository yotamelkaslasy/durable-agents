/* Copy into the owning package (e.g. src/ui/__perf-probe.test.tsx), rename the component,
 * run with `vp test <path>`, read the console table, then delete the file.
 *
 * Reports per size: DOM nodes, mount render, per-commit render, per-commit wall, bailout floor.
 * Every render()/rerender() carries its own <Profiler>; without it actualDuration reads 0.
 */
import { memo, Profiler, type ReactNode } from "react";
import { render } from "@testing-library/react";
import { describe, it } from "vite-plus/test";
import type { Entry } from "./types.ts";
import { clearDerivedCache } from "./derived.ts"; // the module-level memo slot, if any
import { ListView } from "./list-view.tsx";

function build(rows: number): Entry[] {
  // One row of each kind the list renders; keep ids unique and stable.
  return Array.from({ length: rows }, (_, index) => ({ id: `e${String(index)}`, text: `row ${String(index)}` }));
}

function grow(entries: Entry[], step: number): Entry[] {
  const next = entries.slice();
  const last = next.at(-1);
  if (last === undefined) return next;
  next[next.length - 1] = { ...last, text: `${last.text} more ${String(step)}` };
  return next;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

let phase = 0;
function collect(_id: string, _which: string, actual: number): void {
  phase += actual;
}

const Frozen = memo(function Frozen({ children }: { children: ReactNode }) {
  return <>{children}</>;
});

describe("render probe", () => {
  it("attributes the per-commit cost", () => {
    for (const rows of [100, 400, 1000, 2000]) {
      const entries = build(rows);
      clearDerivedCache();

      phase = 0;
      const mountStart = performance.now();
      const view = render(
        <Profiler id="list" onRender={collect}>
          <ListView entries={entries} />
        </Profiler>,
      );
      const mountWall = performance.now() - mountStart;
      const mountRender = phase;
      const dom = view.container.querySelectorAll("*").length;

      const renders: number[] = [];
      const walls: number[] = [];
      let current = entries;
      for (let step = 0; step < 5; step += 1) {
        current = grow(current, step);
        phase = 0;
        const started = performance.now();
        view.rerender(
          <Profiler id="list" onRender={collect}>
            <ListView entries={current} />
          </Profiler>,
        );
        walls.push(performance.now() - started);
        renders.push(phase);
      }

      // Bailout floor: the same element object through a memo whose props did not move.
      const frozen = (
        <Frozen>
          <ListView entries={current} />
        </Frozen>
      );
      view.rerender(frozen);
      phase = 0;
      const floorStart = performance.now();
      view.rerender(frozen);
      const floor = performance.now() - floorStart;

      view.unmount();
      clearDerivedCache();

      // eslint-disable-next-line no-console
      console.log(
        `rows=${String(rows)} dom=${String(dom)} mountRender=${mountRender.toFixed(0)} ` +
          `commitRender=${median(renders).toFixed(1)} commitWall=${median(walls).toFixed(1)} ` +
          `bailoutFloor=${floor.toFixed(1)}`,
      );
    }
  }, 900_000);
});
