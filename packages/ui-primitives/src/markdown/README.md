# Markdown

## Overview

The untrusted assistant-Markdown renderer of `@durable-agents/ui-primitives`, built as a direct mdast pipeline: `parse.ts` owns the grammars, `incremental.ts` the streaming parser, `render.tsx` the node-to-React switch, and `MarkdownText.tsx` the memoized component that freezes all but the trailing two blocks as a message streams. Shiki highlighting (`highlight.ts` -> `shiki-runtime.ts`) and KaTeX (`tex.tsx` -> `katex.tsx`) load lazily; `cjkFriendlyStrong.ts`, `mathCompatibility.ts` and `local-image-syntax.ts` adjust the grammars.

## Interface

- `MarkdownText`: `{ text, streaming?, labels, mentions?, variant?: "body" | "compact", breaks?, decorateText? }`; exported types `MarkdownCodeLabels`, `MarkdownFileMention`, `MarkdownFileMentions`, `MarkdownLabels`, `MarkdownTextDecorator` — `MarkdownText.tsx:MarkdownText`.
- Grammars: `parseGfm` (streaming arm) and `parseGfmWithMath` (settled arm) — `parse.ts:parseGfm`.
- Streaming: `IncrementalMarkdownParser`, `PositionedBlock`, `IncrementalBlocks` — `incremental.ts:IncrementalMarkdownParser`.
- Rendering: `renderBlocks`, `wrapBlockChildren`, `renderFootnoteSection`, `collectReferenceTargets`, `createReferenceTargets`, `MarkdownRenderContext`, `ReferenceTargets` — `render.tsx:renderBlocks`.
- Highlighting: `highlightToHtml`, `StreamingHighlightSession`, `subscribeGrammarLoaded`, `grammarLoadCount` — `highlight.ts:highlightToHtml`; `grammarForHint`/`supportsHighlighting` — `grammar-table.ts:grammarForHint`; `HighlightSpan`, `StreamingHighlightFrame` and the runtime — `shiki-runtime.ts:StreamingHighlightSession`.
- Fence card and toolbar: `CodeBlock`/`CodeBlockProps` — `code-block.tsx:CodeBlock`; `CodeToolbar`/`CodeToolbarProps`/`CodeToolbarLabels` — `code-toolbar.tsx:CodeToolbar`; `useViewportHighlighting` — `use-viewport-highlighting.ts`.
- Math and syntax: `Tex` — `tex.tsx:Tex`; `renderTexToReact` — `katex.tsx:renderTexToReact`; `cjkFriendlyStrong` — `cjkFriendlyStrong.ts:cjkFriendlyStrong`; `mathCompatibility` — `mathCompatibility.ts:mathCompatibility`; `recoverLocalImages` — `local-image-syntax.ts:recoverLocalImages`.
- Link marks and clipboard: `classifyLinkPath`, `LinkIconKind`, `LinkIconMedium` — `link-glyph.tsx:classifyLinkPath`, `link-glyph.tsx:LinkIconMedium`; `writeClipboard` — `write-clipboard.ts:writeClipboard`.
- No subdirectories.

## Invariants

- The settled grammar is the streaming grammar plus the math extensions; within one arm the incremental tail, the one-shot parse and the plain-text projection agree on block boundaries, and a `$$` block is a paragraph while streaming and a math block once settled, by design — `parse.ts`.
- Only the trailing two blocks stay unstable (`incremental.ts:UNSTABLE_TAIL_BLOCKS`); the streaming renderer freezes earlier blocks as cached React elements keyed by absolute source offset — `MarkdownText.tsx:StreamingRenderer`.
- `labels`, `mentions` and `decorateText` must be reference-stable: a new identity discards the streaming render cache, and `CodeBlock` requires a stream-stable React key across growth — `MarkdownText.tsx:MarkdownText`, `code-block.tsx:CodeBlockProps.streaming`.
- A single newline in prose is a soft break: it folds into a space unless the owner passes `breaks`, which draws it as `<br/>` so a chat prompt keeps the lines it was typed with — `MarkdownText.tsx:MarkdownText`, `render.tsx:renderTextLines`.
- `decorateText` lets the owning surface replace plain text with its own nodes (a chat message's confirmed `/name` chip); a value it does not resolve stays literal, the decorator stands down inside an anchor, as the mention resolver does, and with `breaks` on it receives one line at a time — `render.tsx:MarkdownTextDecorator`, `render.tsx:renderTextLines`.
- Link destinations pass the `http:`/`https:`/`mailto:` allowlist, local destinations unwrap to their children, and remote images allow only `http:`/`https:` — `render.tsx:sanitizeUrl`, `render.tsx:remoteImageUrl`.
- Raw HTML renders as literal text (no HTML enters the DOM) and KaTeX runs without trusted commands; the rendered DOM follows the ported pipeline and must not drift — `render.tsx` module contract. The owner options (`breaks`, `decorateText`) are covered by `MarkdownText.test.tsx`.
- Unmapped node types and definitions render nothing rather than throwing, and are dropped so separator newlines land identically to the replaced pipeline — `render.tsx:renderBlocks`, `render.tsx:wrapBlockChildren`.
- Language hints resolve through a `Map` of aliases, so an assistant-authored `constructor` misses instead of resolving an inherited property; an unknown hint falls back to plain text — `grammar-table.ts:LANG_ALIASES`.
- Streaming highlighting re-tokenizes only appended text from saved grammar state and keeps completed line groups and their DOM untouched — `code-block.tsx:CodeBlock`, `shiki-runtime.ts:StreamingHighlightSession`.
- Highlight spans paint through the flavor sheet `--shiki-*` palette variables (no literal colours) with `--shiki-background`, and both flavors name the same palette colour for every rule — `shiki-runtime.ts:CATPPUCCIN_COLOR_REPLACEMENTS`, `shiki-runtime.test.ts`.
- Viewport highlighting activates once, permanently, on first intersection; without `IntersectionObserver` it activates immediately — `use-viewport-highlighting.ts:useViewportHighlighting`.
- Footnotes number in first-reference order, and the section emits one back-reference marker per rendered reference — `render.tsx:MarkdownRenderContext.footnoteOrder`, `render.tsx:renderFootnoteSection`.
- Chrome copy owns no locale: labels and copy arrive through props (`MarkdownLabels`, `CodeToolbarLabels`) — `render.tsx:MarkdownCodeLabels`, `code-toolbar.tsx:CodeToolbarLabels`.
- Local images are recovered only for a whole single-text paragraph whose source matches an absolute, relative or drive path with a known image extension and a space — `local-image-syntax.ts:recoverLocalImages`.
- CJK strong emphasis closes after punctuation only when CJK prose continues without whitespace — `cjkFriendlyStrong.ts:cjkFriendlyStrong`.

## Side Effects

- `highlight.ts:loadShiki` dynamically imports `shiki-runtime.ts` on first highlight, and `tex.tsx:loadTex` dynamically imports `katex.tsx` on first math render; both notify subscribers through module-level listener sets.
- `shiki-runtime.ts` loads grammars asynchronously (`shiki-runtime.ts:ensureGrammar`) and schedules an unref-ed zero-delay warmup that creates the singleton highlighter (`shiki-runtime.ts:warmupTimer`).
- Module-level mutable state persists for the page lifetime: the highlight facade runtime, loading promise, version and listeners (`highlight.ts`), the Shiki highlighter and requested-grammar set (`shiki-runtime.ts`), and the KaTeX renderer, load promise and listeners (`tex.tsx`).
- A document-wide `IntersectionObserver` is created on demand and disconnected when the last observed element is released — `use-viewport-highlighting.ts:HighlightViewport`.
- Clipboard writes go through `navigator.clipboard.writeText`, falling back to a hidden textarea plus `document.execCommand("copy")` appended to `document.body` — `write-clipboard.ts:writeClipboard`.

## Verification

- Run: `pnpm --filter @durable-agents/ui-primitives test`
