/**
 * A typed command that does not declare attachment acceptance.
 *
 * Upstream refuses the submission before dispatch and keeps the draft
 * (`packages/client/ui-conversation/src/client/input/facade.ts`;
 * notice `packages/client/ui-conversation/src/client/locales.ts`). This host's
 * `/compact` and `/plan` both refuse: neither steers an attachment into the model.
 */

import { isCompactCommandDraft } from "./compact-command.ts";
import { isGoalCommandDraft } from "./goal-command.ts";
import { isPlanCommandDraft } from "./plan-command.ts";

export type AttachmentRefusingCommand = "compact" | "plan" | "goal";

/** The command a draft names, when that command refuses attachments. */
export function commandRefusingAttachments(text: string): AttachmentRefusingCommand | undefined {
  if (isCompactCommandDraft(text)) return "compact";
  if (isPlanCommandDraft(text)) return "plan";
  if (isGoalCommandDraft(text)) return "goal";
  return undefined;
}

/** Upstream's one notice. The draft and its files stay in the composer. */
export function attachmentsUnsupportedNotice(command: AttachmentRefusingCommand): string {
  return `/${command} does not accept attachments; remove them first`;
}
