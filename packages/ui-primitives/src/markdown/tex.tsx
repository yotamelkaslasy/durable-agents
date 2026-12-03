/**
 * The math arm's synchronous facade over the dynamically imported KaTeX
 * runtime (`katex.tsx`): the renderer needs a node at render time, but the
 * runtime must not enter the chat page's initial chunk. Until it arrives the
 * arm renders the literal TeX source, then re-renders through the store bump.
 */

import { Fragment, useSyncExternalStore } from "react";
import type { ReactNode } from "react";

type TexRenderer = (value: string, displayMode: boolean) => ReactNode;

let renderer: TexRenderer | null = null;
let load: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

/**
 * Load the KaTeX runtime once. The parity fixtures and any caller that must
 * assert on rendered math await this; a render before it settles shows source.
 */
function loadTex(): Promise<void> {
  load ??= import("./katex.tsx").then((module) => {
    renderer = module.renderTexToReact;
    version += 1;
    for (const listener of listeners) listener();
  });
  return load;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): number {
  return version;
}

/** One math node: KaTeX's tree once the runtime is loaded, the TeX source before that. */
export function Tex({ value, display }: { value: string; display: boolean }): ReactNode {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  if (renderer === null) {
    void loadTex();
    return <Fragment>{value}</Fragment>;
  }
  return <Fragment>{renderer(value, display)}</Fragment>;
}
