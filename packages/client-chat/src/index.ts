// The header uses the existing tool-record path label through this app dependency.
export { basename } from "@durable-agents/client-tools";
// The Chat target and the panel that composes the conversation through the registry.
export { ChatPlanPanel } from "./ui/chat-plan-panel.tsx";
export { CHAT_TARGET } from "./target.tsx";
export { ChatPanel } from "./ui/chat-panel.tsx";
// The markdown renderer is shared with the trajectory inspector.
export { ChatMarkdown } from "./ui/chat-markdown.tsx";
// The trajectory Source pane uses the same transcript disclosure control.
export { ChatAccordion } from "./ui/chat-accordion.tsx";
// The composer's skill preview dialog: the app owns the read and the open state.
export { ChatSkillPreview } from "./ui/chat-skill-preview.tsx";
// Composer facts and helpers the route composes with.
export { type ChatAttachment, toSubmitAttachments } from "./composer/chat-attachments.ts";
export {
  COMPACT_COMMAND,
  GOAL_COMMAND,
  PLAN_COMMAND,
  refuseUnknownCommand,
  type ChatCommand,
  type UnknownCommandRefusal,
} from "./composer/chat-commands.ts";
export {
  GOAL_USAGE_TEXT,
  goalCommandArguments,
  isGoalCommandDraft,
  runGoalCommand,
} from "./composer/goal-command.ts";
export {
  compactCommandArguments,
  COMPACT_USAGE_TEXT,
  isCompactCommandDraft,
} from "./composer/compact-command.ts";
export {
  attachmentsUnsupportedNotice,
  commandRefusingAttachments,
} from "./composer/command-attachments.ts";
export { isPlanCommandDraft, runPlanCommand, PLAN_USAGE_TEXT } from "./composer/plan-command.ts";
export {
  referenceItemsFromCandidates,
  referenceItemsFromSessions,
  type ReferenceCompletionItem,
  type ReferenceSection,
} from "./composer/reference-completions.ts";
export { useComposerDraft } from "./composer/chat-drafts.ts";
export { useComposerDraftsStore } from "./composer-drafts-store.ts";
// The send journal: written at Enter, restored as a draft and never re-sent on its own.
export { useComposerOutboxStore, type OutboxEntry } from "./composer-outbox-store.ts";
export {
  type ComposerOutboxNotice,
  ChatComposerOutboxNotice,
} from "./ui/chat-composer-outbox-notice.tsx";
// The rows a Stop parks: the host withdrew them, the page keeps them until the reader acts.
export { useComposerParkedStore, type ParkedQueueRow } from "./composer-parked-store.ts";
// The reader's own memory: where each session was left, and the prompts it already sent.
export { useChatScrollPositionStore, TAIL_DISTANCE_PX } from "./chat-scroll-position-store.ts";
export { useComposerHistoryStore } from "./composer-history-store.ts";
// The pending question's answer draft: the panel owns it; the type is part of the card surface.
export { useQuestionDraft } from "./ui/use-question-draft.ts";
export type { QuestionDraft } from "./question-drafts-store.ts";
export { useChatAttachmentBehavior } from "./hooks/use-chat-attachment-behavior.ts";
// The reader's work-details preferences: browser-local, hydrated after paint.
export { useWorkDetailsPreferences } from "./hooks/use-work-details.ts";
export { useWorkDetailsStore, type WorkDetailsPreferences } from "./work-details-store.ts";
// The performance-and-usage detail preference, beside the work-details preferences.
export {
  asPerformanceUsage,
  DEFAULT_PERFORMANCE_USAGE,
  PERFORMANCE_USAGE_LABELS,
  PERFORMANCE_USAGE_MODES,
  type PerformanceUsageMode,
} from "./performance-usage.ts";
// The shared model catalog popup; Settings > General renders the same browser.
export { ChatModelPicker } from "./ui/chat-model-picker.tsx";
export { codeModeEventsFromActivity } from "./ui/code-mode-activity.ts";
export type { CodeModeEvent } from "./ui/chat-code-mode-events.tsx";
// The content width's preference store and its server-readable first-paint mirror. The app
// shell reads the cookie through the root loader and renders `--chat-user-width` itself.
export {
  CHAT_WIDTH_PAINT_COOKIE_NAME,
  CHAT_WIDTH_STORAGE_KEY,
  CONTENT_MIN as CHAT_CONTENT_MIN,
  chatWidthFirstPaintFromCookieHeader,
  clampStoredWidth,
  clearChatWidthPreference,
  parseChatWidthPaint,
  persistChatWidthFirstPaint,
  readChatWidthFirstPaint,
  readChatWidthPreference,
  subscribeChatWidth,
  writeChatWidthPreference,
} from "./ui/chat-width-first-paint.ts";
