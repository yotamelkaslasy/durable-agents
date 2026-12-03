import { createHighlighterCoreSync } from "shiki/core";
import {
  createJavaScriptRegexEngine,
  defaultJavaScriptRegexConstructor,
} from "shiki/engine/javascript";
import langTs from "@shikijs/langs/typescript";
import langBash from "@shikijs/langs/shellscript";
import langJson from "@shikijs/langs/json";
import catppuccinFrappe from "@shikijs/themes/catppuccin-frappe";
import type { GrammarState, HighlighterCore, ThemedToken } from "shiki/core";
import type { CSSProperties } from "react";
import { grammarForHint } from "./grammar-table.ts";

type LangModule = { default: typeof langTs };

const LANGS = [langTs, langBash, langJson];

const LAZY_GRAMMARS = new Map<string, () => Promise<LangModule>>([
  ["python", () => import("@shikijs/langs/python")],
  ["ruby", () => import("@shikijs/langs/ruby")],
  ["go", () => import("@shikijs/langs/go")],
  ["rust", () => import("@shikijs/langs/rust")],
  ["java", () => import("@shikijs/langs/java")],
  ["c", () => import("@shikijs/langs/c")],
  ["cpp", () => import("@shikijs/langs/cpp")],
  ["csharp", () => import("@shikijs/langs/csharp")],
  ["kotlin", () => import("@shikijs/langs/kotlin")],
  ["swift", () => import("@shikijs/langs/swift")],
  ["php", () => import("@shikijs/langs/php")],
  ["yaml", () => import("@shikijs/langs/yaml")],
  ["toml", () => import("@shikijs/langs/toml")],
  ["ini", () => import("@shikijs/langs/ini")],
  ["markdown", () => import("@shikijs/langs/markdown")],
  ["mdx", () => import("@shikijs/langs/mdx")],
  ["html", () => import("@shikijs/langs/html")],
  ["css", () => import("@shikijs/langs/css")],
  ["scss", () => import("@shikijs/langs/scss")],
  ["less", () => import("@shikijs/langs/less")],
  ["sql", () => import("@shikijs/langs/sql")],
  ["xml", () => import("@shikijs/langs/xml")],
  ["lua", () => import("@shikijs/langs/lua")],
  ["bat", () => import("@shikijs/langs/bat")],
  ["powershell", () => import("@shikijs/langs/powershell")],
  ["fish", () => import("@shikijs/langs/fish")],
  ["dotenv", () => import("@shikijs/langs/dotenv")],
  ["log", () => import("@shikijs/langs/log")],
  ["csv", () => import("@shikijs/langs/csv")],
  ["diff", () => import("@shikijs/langs/diff")],
  ["http", () => import("@shikijs/langs/http")],
  ["rst", () => import("@shikijs/langs/rst")],
  ["latex", () => import("@shikijs/langs/latex")],
  ["bibtex", () => import("@shikijs/langs/bibtex")],
  ["asciidoc", () => import("@shikijs/langs/asciidoc")],
  ["r", () => import("@shikijs/langs/r")],
  ["julia", () => import("@shikijs/langs/julia")],
  ["dart", () => import("@shikijs/langs/dart")],
  ["scala", () => import("@shikijs/langs/scala")],
  ["clojure", () => import("@shikijs/langs/clojure")],
  ["erlang", () => import("@shikijs/langs/erlang")],
  ["elixir", () => import("@shikijs/langs/elixir")],
  ["haskell", () => import("@shikijs/langs/haskell")],
  ["fsharp", () => import("@shikijs/langs/fsharp")],
  ["vb", () => import("@shikijs/langs/vb")],
  ["perl", () => import("@shikijs/langs/perl")],
  ["verilog", () => import("@shikijs/langs/verilog")],
  ["system-verilog", () => import("@shikijs/langs/system-verilog")],
  ["graphql", () => import("@shikijs/langs/graphql")],
  ["proto", () => import("@shikijs/langs/proto")],
  ["hcl", () => import("@shikijs/langs/hcl")],
  ["nix", () => import("@shikijs/langs/nix")],
  ["vue", () => import("@shikijs/langs/vue")],
  ["svelte", () => import("@shikijs/langs/svelte")],
  ["make", () => import("@shikijs/langs/make")],
  ["cmake", () => import("@shikijs/langs/cmake")],
  ["groovy", () => import("@shikijs/langs/groovy")],
]);

/**
 * The official Catppuccin Frappé theme is the scope map: it decides which TextMate
 * scope gets which Catppuccin color and which font style. Its literal colors are
 * replaced with the flavor sheet's `--shiki-*` palette variables, so one tokenization
 * paints both Frappé and Latté; the two themes use the same palette name for every
 * rule (pinned by `shiki-runtime.test.ts`). The background stays the repo's code
 * surface (`--shiki-background`) rather than the theme's editor background.
 */
const CATPPUCCIN_THEME = "catppuccin-frappe";

export const CATPPUCCIN_COLOR_REPLACEMENTS: Record<string, string> = {
  "#f2d5cf": "var(--shiki-rosewater)",
  "#eebebe": "var(--shiki-flamingo)",
  "#f4b8e4": "var(--shiki-pink)",
  "#ca9ee6": "var(--shiki-mauve)",
  "#e78284": "var(--shiki-red)",
  "#ea999c": "var(--shiki-maroon)",
  "#ef9f76": "var(--shiki-peach)",
  "#e5c890": "var(--shiki-yellow)",
  "#a6d189": "var(--shiki-green)",
  "#81c8be": "var(--shiki-teal)",
  "#99d1db": "var(--shiki-sky)",
  "#85c1dc": "var(--shiki-sapphire)",
  "#8caaee": "var(--shiki-blue)",
  "#babbf1": "var(--shiki-lavender)",
  "#a5adce": "var(--shiki-subtext0)",
  "#949cbb": "var(--shiki-overlay2)",
  "#303446": "var(--shiki-background)",
  "#c6d0f5": "var(--shiki-foreground)",
};

const regexEngine = createJavaScriptRegexEngine({
  forgiving: true,
  regexConstructor: (pattern) =>
    defaultJavaScriptRegexConstructor(pattern, {
      lazyCompileLength: Number.POSITIVE_INFINITY,
    }),
});

let singleton: HighlighterCore | undefined;

const BOOT_GRAMMAR_WARMUPS = [
  { lang: "typescript", code: "const answer: number = 42" },
  { lang: "shellscript", code: "printf '%s\\n' \"$HOME\"" },
  { lang: "json", code: '{"ready":true}' },
] as const;

function createHighlighter(): HighlighterCore {
  const instance = createHighlighterCoreSync({
    themes: [catppuccinFrappe],
    langs: LANGS,
    engine: regexEngine,
  });
  for (const sample of BOOT_GRAMMAR_WARMUPS) {
    instance.codeToTokens(sample.code, {
      lang: sample.lang,
      theme: CATPPUCCIN_THEME,
      colorReplacements: CATPPUCCIN_COLOR_REPLACEMENTS,
      tokenizeTimeLimit: 0,
    });
  }
  return instance;
}

function highlighter(): HighlighterCore {
  singleton ??= createHighlighter();
  return singleton;
}

const requested = new Set<string>();
const listeners = new Set<() => void>();

export function onGrammarLoaded(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function ensureGrammar(resolved: string): boolean {
  const load = LAZY_GRAMMARS.get(resolved);
  if (load === undefined) return true;
  if (highlighter().getLoadedLanguages().includes(resolved)) return true;
  if (!requested.has(resolved)) {
    requested.add(resolved);
    void load().then((mod) => {
      highlighter().loadLanguageSync(mod.default);
      for (const listener of listeners) listener();
    });
  }
  return false;
}

const warmupTimer = setTimeout(() => {
  highlighter();
}, 0);
(warmupTimer as { unref?: () => void }).unref?.();

export function highlightToHtml(code: string, lang: string | undefined): string | undefined {
  const resolved = grammarForHint(lang);
  if (resolved === undefined) return undefined;
  if (!ensureGrammar(resolved)) return undefined;
  return highlighter().codeToHtml(code, {
    lang: resolved,
    theme: CATPPUCCIN_THEME,
    colorReplacements: CATPPUCCIN_COLOR_REPLACEMENTS,
  });
}

export interface HighlightSpan {
  text: string;
  style: CSSProperties;
}

const DECORATION_BITS: readonly (readonly [number, string])[] = [
  [4, "underline"],
  [8, "line-through"],
];

function spanStyle(token: ThemedToken): CSSProperties {
  const style: CSSProperties = { color: token.color };
  const bits = token.fontStyle ?? 0;
  if ((bits & 1) !== 0) style.fontStyle = "italic";
  if ((bits & 2) !== 0) style.fontWeight = "bold";
  const decorations = DECORATION_BITS.filter(([bit]) => (bits & bit) !== 0);
  if (decorations.length > 0)
    style.textDecoration = decorations.map(([, value]) => value).join(" ");
  return style;
}

function lineSpans(line: ThemedToken[]): HighlightSpan[] {
  const spans: HighlightSpan[] = [];
  let pendingWhitespace = "";
  for (const [index, token] of line.entries()) {
    if (/^\s+$/.test(token.content) && index + 1 < line.length) {
      pendingWhitespace += token.content;
      continue;
    }
    spans.push({ text: pendingWhitespace + token.content, style: spanStyle(token) });
    pendingWhitespace = "";
  }
  return spans;
}

export class StreamingHighlightSession {
  private resolved: string | undefined;
  private prefix = "";
  private spans: HighlightSpan[][] = [];
  private state: GrammarState | undefined;
  private lastCode: string | undefined;
  private lastLang: string | undefined;
  private lastResult: HighlightSpan[][] | undefined;
  private generation = 0;
  private lastFrame: StreamingHighlightFrame | undefined;

  private reset(resolved: string | undefined): void {
    this.resolved = resolved;
    this.prefix = "";
    this.spans = [];
    this.state = undefined;
    this.generation += 1;
    this.lastFrame = undefined;
  }

  private tokenize(resolved: string, text: string): ThemedToken[][] {
    return highlighter().codeToTokensBase(text, {
      lang: resolved,
      theme: CATPPUCCIN_THEME,
      colorReplacements: CATPPUCCIN_COLOR_REPLACEMENTS,
      ...(this.state === undefined ? {} : { grammarState: this.state }),
    });
  }

  updateFrame(code: string, lang: string | undefined): StreamingHighlightFrame | undefined {
    if (code === this.lastCode && lang === this.lastLang && this.lastFrame !== undefined) {
      return this.lastFrame;
    }
    this.lastCode = code;
    this.lastLang = lang;
    this.lastResult = undefined;
    const resolved = grammarForHint(lang);
    if (resolved === undefined || !ensureGrammar(resolved)) {
      this.reset(undefined);
      return undefined;
    }
    if (resolved !== this.resolved || !code.startsWith(this.prefix)) this.reset(resolved);
    const firstNewLine = this.spans.length;
    const rest = code.slice(this.prefix.length);
    const lastNewline = rest.lastIndexOf("\n");
    if (lastNewline >= 0) {
      const grownEnd = rest[lastNewline - 1] === "\r" ? lastNewline - 1 : lastNewline;
      const tokens = this.tokenize(resolved, rest.slice(0, grownEnd));
      for (const line of tokens) this.spans.push(lineSpans(line));
      this.state = highlighter().getLastGrammarState(tokens);
      this.prefix = code.slice(0, this.prefix.length + lastNewline + 1);
    }
    this.lastFrame = {
      generation: this.generation,
      appended: this.spans.slice(firstNewLine),
      tail: this.tokenize(resolved, rest.slice(lastNewline + 1)).map(lineSpans),
    };
    return this.lastFrame;
  }

  update(code: string, lang: string | undefined): readonly HighlightSpan[][] | undefined {
    if (code === this.lastCode && lang === this.lastLang && this.lastResult !== undefined) {
      return this.lastResult;
    }
    const frame = this.updateFrame(code, lang);
    if (frame === undefined) return undefined;
    this.lastResult = [...this.spans, ...frame.tail];
    return this.lastResult;
  }
}

export interface StreamingHighlightFrame {
  readonly generation: number;
  readonly appended: readonly HighlightSpan[][];
  readonly tail: readonly HighlightSpan[][];
}
