# Client tools source

## Overview
The tool-row models and the cards that render contract tool facts. The row models are readers of the committed `ToolCallView` fields — `rowState`, `outcome`, `input`, `output`, `details` — that `@durable-agents/contracts` already carries, so they do not re-derive a fact the host owns (`tool-row-state.ts:toolResultCard`, `skill-row.ts:skillRowModel`). `index.ts` re-exports the whole surface. The rows that compose app-owned seats — the disclosure store's accordion, the copy-toast hook, the plan card, the transcript's line styles — stay in `apps/web` (`index.ts:1-12`).

## Interface
- Row vocabulary: `ToolRowVariant`/`toolRowVariant` (`tool-row-variant.ts:toolRowVariant`), `ToolResultCard`/`toolResultCard` (`tool-row-state.ts:toolResultCard`), `SHELL_TOOL_LABEL`/`isShellTool` (`tool-row-shell.ts:isShellTool`), `formatToolArguments`/`formatToolOutput` (`tool-row-format.ts:formatToolArguments`).
- File and shell readers: `FileToolView` with `read`, `image`, `diff`, `paths`, `entries`, `matches`, `git-status`, `git-diff` and `text` kinds (`file-tool-view.ts:FileToolView`), `fileToolView`/`pendingFileToolView`/`readLinesFact` (`file-tool-view.ts:fileToolView`); `ShellOutput`/`parseShellOutput`/`failedExitLabel` (`tool-call-part.ts:failedExitLabel`).
- LSP model: `LSP_TOOL_NAME`, `LSP_OPERATIONS`, `lspRowModel` (`lsp-row.ts:lspRowModel`). Terminal model: `TERMINAL_TOOL_NAMES` (six tools), `terminalToolView`, `terminalRowSummary` (`terminal-tool-view.ts:terminalToolView`).
- Recorded-entity models: `DetailCardModel` (`tool-row-details.ts:DetailCardModel`), `toolRecordDetails`/`structuredValueCard` (`tool-record-view.ts:toolRecordDetails`), `ToolActivityView`/`toolActivityView` (`tool-activity-view.ts:toolActivityView`), `todoRowModel`/`askTranscriptModel`/`planCardModel` (`tool-row-kinds.ts:planCardModel`), `skillRowModel` (`skill-row.ts:skillRowModel`).
- Cards: `ToolCallBody` (`chat-tool-call-body.tsx:ToolCallBody`), `ChatToolDetailsCard` (`chat-tool-details-card.tsx:ChatToolDetailsCard`), `ChatToolActivityCard`, `ChatLspCard`, `ChatTerminalCard` (`chat-terminal-card.tsx:ChatTerminalCard`), `ChatExitCapsule` (`chat-exit-capsule.tsx:ChatExitCapsule`), and `statusFor`/`ToolCallStatusAnnouncement` (`chat-tool-call-status-dot.tsx:ToolCallStatusAnnouncement`).
- Code renderers: `languageForPath`/`languageForText` (`code-language.ts:languageForPath`), `escapeHtml`/`renderCodeBlockHtml`/`renderCodeInnerHtml`/`foldCodeBlockHtml` (`code-highlight.ts:renderCodeBlockHtml`).

## Invariants
- `statusFor` is a lookup over host fields, never a derivation; it returns only `Streaming args`, `Running`, `Done`, `Failed`, `Stopped` and `Denied`. `Needs approval`, `Timed out` and `Output capped` are not carried because no host producer exists (`chat-tool-call-status-dot.tsx:1-21`).
- No visible status mark is drawn: a settled row announces nothing and a pending or failed row states its words in a visually hidden `role="status"` (`chat-tool-call-status-dot.tsx:ToolCallStatusAnnouncement`).
- A decoder that cannot read its payload returns `null`, leaving the caller the raw In/Out text; a tool named by a decoder never falls back to generic JSON (`lsp-row.ts:15-20`, `tool-record-view.ts:13-17`).
- `read` prefers the committed `details.lines` window over re-parsing the numbered text, and an image read states `{ mimeType, bytes, width?, height? }` without its payload (`file-tool-view.ts:26-45`).
- Exactly one highlighter exists: the repo's shiki facade (`@durable-agents/ui-primitives/highlight`), with no second engine and no per-call theme string (`code-highlight.ts:8-20`).

## Side Effects
- The exported cards render DOM; no module here opens a socket or reads a file, and this package may not import Chord (`tool-call-part.ts:3-8`).
- `ToolCallBody` renders escaped source first and injects highlighted HTML when the async render resolves, cancelling the update on unmount (`chat-tool-call-body.tsx:102-123`).
- Read/search bodies cap their scrollport at eight line-heights (`chat-tool-call-body.module.css:206-209`).

## Verification
- Run: `pnpm --filter @durable-agents/client-tools test`
