export { supportsHighlighting } from "./grammar-table.ts";
export type { HighlightSpan, StreamingHighlightFrame } from "./shiki-runtime.ts";

type Runtime = typeof import("./shiki-runtime.ts");

let runtime: Runtime | null = null;
let loading: Promise<void> | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function loadShiki(): Promise<void> {
  loading ??= import("./shiki-runtime.ts").then((module) => {
    runtime = module;
    module.onGrammarLoaded(notify);
    notify();
  });
  return loading;
}

export function subscribeGrammarLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function grammarLoadCount(): number {
  return version;
}

export function highlightToHtml(code: string, lang: string | undefined): string | undefined {
  if (runtime === null) {
    void loadShiki();
    return undefined;
  }
  return runtime.highlightToHtml(code, lang);
}

export class StreamingHighlightSession {
  private session: InstanceType<Runtime["StreamingHighlightSession"]> | null = null;

  private ensure(): InstanceType<Runtime["StreamingHighlightSession"]> | null {
    if (runtime === null) {
      void loadShiki();
      return null;
    }
    this.session ??= new runtime.StreamingHighlightSession();
    return this.session;
  }

  updateFrame(code: string, lang: string | undefined) {
    return this.ensure()?.updateFrame(code, lang);
  }

  update(code: string, lang: string | undefined) {
    return this.ensure()?.update(code, lang);
  }
}
