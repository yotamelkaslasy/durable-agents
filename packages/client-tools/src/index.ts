/**
 * The tool row's models: the variant and status vocabulary, the file/structured result views,
 * the shell payload reader, the recorded-entity detail models, the LSP result model, and the
 * cards that render those contract facts (`ToolCallBody`, `ChatToolDetailsCard`,
 * `ChatLspCard`, the status dot).
 *
 * The rows that compose app-owned seats — the disclosure store's accordion, the copy-toast hook,
 * the plan card, the transcript's line styles — stay in `apps/web`. A git producer is still
 * absent (the host installs none of those tools), but the six `terminal_*` producers ship with
 * the terminal capability, so their decoded views and cards live here too:
 * `terminal-tool-view.ts` (name + committed `details` → card model) and `chat-terminal-card.tsx`
 * (the send card through the shipped `TerminalBlock`, the five receipts through `ChatToolDetailsCard`).
 */
export * from "./record.js";
export * from "./file-tool-view.js";
export * from "./lsp-row.js";
export * from "./tool-call-part.js";
export * from "./tool-row-variant.js";
export * from "./tool-row-state.js";
export * from "./tool-row-shell.js";
export * from "./tool-row-format.js";
export * from "./tool-row-details.js";
export * from "./tool-activity-view.js";
export * from "./tool-record-view.js";
export * from "./chat-tool-activity-card.js";
export * from "./tool-row-kinds.js";
export * from "./todo-status.js";
export * from "./skill-row.js";
export * from "./chat-tool-details-card.js";
export * from "./chat-lsp-card.js";
export * from "./terminal-tool-view.js";
export * from "./chat-terminal-card.js";
export * from "./chat-exit-capsule.js";
export * from "./chat-tool-call-body.js";
export * from "./chat-tool-call-status-dot.js";
export { languageForPath, languageForText } from "./code-language.js";
export {
  escapeHtml,
  foldCodeBlockHtml,
  renderCodeBlockHtml,
  renderCodeInnerHtml,
} from "./code-highlight.js";
