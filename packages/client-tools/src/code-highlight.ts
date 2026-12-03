import {
  highlightToHtml,
  subscribeGrammarLoaded,
  supportsHighlighting,
} from "@durable-agents/ui-primitives/highlight";

// The language hint table, shared with the read card's frame (the reference keeps it in
// `utils/code-language.ts`; this port keeps it beside its consumer).
export { languageForPath, languageForText } from "./code-language.js";

/**
 * The code renderer the tool body injects, ported from the reference's
 * `apps/web/src/features/ai/ui/code-highlight.ts:1-36`.
 *
 * **The named engine adaptations in this port.** The reference's escaped-text first paint,
 * async highlighted markup and fold contract are kept, but the engine behind them is this
 * repo's own shiki facade (`@durable-agents/ui-primitives/highlight`, over
 * `packages/ui-primitives/src/markdown/shiki-runtime.ts`), because the reference drives
 * `@tanstack/highlight` and this repo's dependency policy excludes the reference's TanStack
 * layers (AGENTS.md). `code-highlight-engine.ts` is **not** ported and no second highlighter
 * is added: one engine, the one this repo already owns.
 *
 * The reference's `codeThemeCss` is also not ported: the facade paints through the flavor
 * sheet's `--shiki-*` palette, so there is no per-call palette string to return.
 *
 * The facade's `highlightToHtml(code, lang)` returns `undefined` until the grammar for that
 * language has loaded, which is the same "escaped source first, highlighted markup when it
 * arrives" contract the reference's `await import()` engine has. `subscribeGrammarLoaded` is
 * the retry signal and `supportsHighlighting` is the plain-text gate, so a language with no
 * grammar never waits for one that will not come.
 */

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const RETRY_MS = 50;

/**
 * The facade's markup for a language it can highlight, or null while the grammar is still
 * loading. `supportsHighlighting` false is the "never" case, which the caller paints as plain
 * escaped text.
 */
function onceHighlighted(code: string, lang: string | undefined): string | null {
  if (!supportsHighlighting(lang)) return null;
  const html = highlightToHtml(code, lang);
  return html === undefined ? null : html;
}

/**
 * Resolve the facade's markup, retrying on its own load notification. A language it does not
 * know resolves to null immediately: that is the reference's plain-text fallback, not a
 * failure to report.
 */
function highlighted(code: string, lang: string | undefined): Promise<string | null> {
  if (!supportsHighlighting(lang)) return Promise.resolve(null);
  const first = onceHighlighted(code, lang);
  if (first !== null) return Promise.resolve(first);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: string | null): void => {
      if (done) return;
      done = true;
      unsubscribe();
      clearInterval(timer);
      resolve(value);
    };
    const attempt = (): void => {
      const html = onceHighlighted(code, lang);
      if (html !== null) finish(html);
    };
    const unsubscribe = subscribeGrammarLoaded(attempt);
    const timer = setInterval(attempt, RETRY_MS);
  });
}

/** Split a `<pre>` body into one entry per line, keeping each line's own token markup. */
function innerOf(html: string): string {
  return html.replace(/^<pre[^>]*>/, "").replace(/<\/pre>\s*$/, "");
}

function linesOfHtml(html: string): string[] {
  const lines = innerOf(html).split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * The facade's lines, or the escaped source when the language has no grammar. Numbers start
 * at the window's own first line, so a continuation read's gutter continues the file.
 */
function linesOf(
  code: string,
  html: string | null,
  firstLineNumber: number,
): Array<{ line: string; number: number }> {
  const lines = html === null ? escapedLines(code) : linesOfHtml(html);
  return lines.map((line, index) => ({ line, number: firstLineNumber + index }));
}

/** The escaped source, one line per entry: the first paint and the plain-text fallback. */
function escapedLines(code: string): string[] {
  const lines = code.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map(escapeHtml);
}

/**
 * The highlighted inner markup for a block, wrapped so a caller can read line numbers or fold
 * without reparsing token markup. The escaped source is what the caller paints until this
 * resolves.
 */
export async function renderCodeInnerHtml(code: string, lang?: string): Promise<string> {
  const html = await highlighted(code, lang);
  return html === null ? escapeHtml(code) : innerOf(html);
}

export async function renderCodeBlockHtml(
  code: string,
  options: {
    readonly lang?: string | undefined;
    readonly lineNumbers?: boolean | undefined;
    /** The window's 1-based first line; the gutter starts there (default 1). */
    readonly firstLineNumber?: number | undefined;
  } = {},
): Promise<string> {
  const html = await highlighted(code, options.lang);
  return wrapLines(linesOf(code, html, options.firstLineNumber ?? 1), options.lineNumbers ?? true);
}

/**
 * The folded reading, or null when the block is short enough not to fold. The folded markup
 * keeps only the head and the tail, so the hidden middle is not in the DOM at all and browser
 * find cannot reach it — the reference's own contract for this treatment.
 */
export async function foldCodeBlockHtml(
  code: string,
  options: {
    readonly lang?: string | undefined;
    readonly lineNumbers?: boolean | undefined;
    /** The window's 1-based first line; both the head and the tail number from it. */
    readonly firstLineNumber?: number | undefined;
    readonly head: number;
    readonly tail: number;
  },
): Promise<string | null> {
  const firstLineNumber = options.firstLineNumber ?? 1;
  const plain = escapedLines(code);
  if (plain.length <= options.head + options.tail) return null;
  const html = await highlighted(code, options.lang);
  const lines = html === null ? plain : linesOfHtml(html);
  if (lines.length <= options.head + options.tail) return null;
  const head = lines.slice(0, options.head);
  const tail = lines.slice(lines.length - options.tail);
  // The tail keeps its real numbers: it starts where the hidden middle ends, on the same
  // window offset as the head.
  const tailStart = firstLineNumber + lines.length - options.tail;
  return wrapLines(
    [
      ...head.map((line, index) => ({ line, number: firstLineNumber + index })),
      ...tail.map((line, index) => ({ line, number: tailStart + index })),
    ],
    options.lineNumbers ?? true,
  );
}

/**
 * One `<span data-line>` per entry, numbered in source order: a folded tail keeps its own
 * numbers instead of restarting at 1, and a window keeps the file's numbering rather than the
 * window's. The gutter cell is outside the `aria-hidden` line body, because the number is
 * decoration a screen reader reading the source must not read.
 */
function wrapLines(
  entries: readonly { readonly line: string; readonly number: number }[],
  lineNumbers: boolean,
): string {
  return `<div data-da-code-block>${entries
    .map(
      (entry) =>
        `<span data-line="${entry.number}">${
          lineNumbers ? `<span data-line-number aria-hidden="true">${entry.number}</span>` : ""
        }<span data-line-content>${entry.line}</span></span>`,
    )
    .join("")}</div>`;
}
