# Composer Model

## Overview
The composer's model layer: the command rows and typed command drafts, the attachment intake and wire projection, the `@` mention grammar and completion rows, the trigger-menu data model, and the one-session draft hook. It renders nothing and owns no store: the components live in `../ui/`, the stores in `../`, and this directory turns drafts, files and host candidate answers into the values those layers consume.

## Interface
- `chat-commands.ts`: `ChatCommand`, `COMPACT_COMMAND`, `PLAN_COMMAND`, `GOAL_COMMAND`, `CHAT_COMMANDS`, `ADD_FILE_COMMAND`, `COMPOSER_MENU_COMMANDS`, `matchingChatCommands`, `refuseUnknownCommand` and `leadingSlashToken`.
- `compact-command.ts`, `plan-command.ts`, `goal-command.ts`: `isCompactCommandDraft`/`isPlanCommandDraft`/`isGoalCommandDraft`, the argument extractors, `COMPACT_USAGE_TEXT`/`PLAN_USAGE_TEXT`/`GOAL_USAGE_TEXT`, `parsePlanCommand`, `runPlanCommand` and `runGoalCommand`.
- `command-attachments.ts`: `commandRefusingAttachments` and `attachmentsUnsupportedNotice`.
- `chat-attachments.ts`: `ChatAttachment`, `readFilesAsAttachments`, `toSubmitAttachments`, `appendAttachments`, `appendAttachmentsWithinBudget`, `attachmentPayloadBytes`, `formatFileSize`, `fileExtension`, the `CanvasImageCodec` seam, and the re-exported wire caps.
- `mention-grammar.ts`: `MENTION_MAX_REFERENCES`, the `Mention` union, `extractMentions`, `activeAtToken` and `formatFileMention`.
- `reference-completions.ts` and `reference-crumbs.ts`: `ReferenceCompletionItem`, `ReferenceSection`, `referenceItemsFromCandidates`, `referenceItemsFromSessions` and `crumbsFor`.
- `trigger-items.ts`: `TriggerItem`, `TriggerGroup`, `TriggerCrumb`, `TriggerVerb`, `commandGroup`, `skillGroup`, `matchingSkillItems`, `referenceGroup`, `triggerOptionId` and `capTriggerGroups`.
- `chat-drafts.ts`: `useComposerDraft(sessionId)`.
- No subdirectories.

## Invariants
- Only `/compact`, `/plan` and `/goal` are registered commands; a leading `/name` token naming a session skill in the user-invocable catalog is a skill gesture and is sent, while any other unknown leading `/name` is refused by name and slash text later in a sentence or a path-shaped token stays prose (`chat-commands.ts:refuseUnknownCommand`).
- The picker opens only while the draft is one bare `/token`, so a submitted `/name args` never reopens it; a pick replaces exactly the token bounds (`chat-commands.ts:leadingSlashToken`).
- `/plan` and `/goal` keep host truth: the page only strips the token and dispatches, a rejected host write is the command's failure result, and the page keeps no plan-mode or goal flag of its own (`plan-command.ts:runPlanCommand`, `goal-command.ts:runGoalCommand`).
- A `/compact`, `/plan` or `/goal` draft that carries attachments is refused before dispatch, and its draft and files stay in the composer (`command-attachments.ts:commandRefusingAttachments`).
- Attachments split by MIME, never by extension; accepted kinds are the four raster image types plus text and the listed application text types, and every cap comes from `@durable-agents/contracts` (`chat-attachments.ts:readFilesAsAttachments`).
- A within-caps image passes byte for byte; otherwise a PNG is retried as PNG at the scaled edge before the JPEG quality ladder, and the smallest encode is returned rather than truncated (`chat-attachments.ts:normalizeImage`).
- The per-submission byte budget is re-checked against the draft the append actually lands on; duplicate ids are skipped silently and an attachment already in the draft is never dropped (`chat-attachments.ts:appendAttachmentsWithinBudget`).
- An image travels as an image only when its data URL decodes; otherwise its text arm travels, so a broken image still reaches the host as a file (`chat-attachments.ts:toSubmitAttachments`).
- A mention is a whitespace-opened `@token` or `@session:<id>`; at most three references, sessions before files, deduped, and a path that needs quoting is written `@"..."` (`mention-grammar.ts:extractMentions`, `mention-grammar.ts:formatFileMention`).
- Completion rows are host-ranked: a directory labels with a trailing slash and drills, a session is `Subagents` only when the host says direct subagent, and a workspace detail appears only when it differs from the requester's (`reference-completions.ts:referenceItemsFromCandidates`, `reference-completions.ts:referenceItemsFromSessions`).
- Each trigger source is capped at eight rows independently; a cut group states how many rows it withheld, and a pending `@` read keeps its previous rows visible (`trigger-items.ts:capTriggerGroups`, `trigger-items.ts:referenceGroup`).
- Draft hydration is explicit and post-paint; a keystroke typed before hydration wins over the stored text (`chat-drafts.ts:useComposerDraft`).

## Side Effects
- Intake decodes and re-encodes images with `createImageBitmap` and a canvas, and reads files into data URLs through `FileReader` (`chat-attachments.ts:encodeWithCanvas`, `chat-attachments.ts:readAsDataUrl`).
- `useComposerDraft` hydrates the composer-drafts store on mount and routes every write through it, so a write from anywhere in the tab reaches the mounted composer (`chat-drafts.ts:useComposerDraft`).
- The runners call the caller's host writes: `/plan` awaits `setPlanMode`, `/goal` awaits `send`, and neither holds a timer or subscription of its own (`plan-command.ts:runPlanCommand`, `goal-command.ts:runGoalCommand`).
- No network access, storage key or global listener lives in this directory.

## Verification
- Run: `pnpm --filter @durable-agents/client-chat test`
