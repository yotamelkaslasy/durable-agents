import { useEffect, useRef } from "react";
import { toast } from "sonner";

import {
  appendAttachmentsWithinBudget,
  attachmentPayloadBytes,
  readFilesAsAttachments,
} from "../composer/chat-attachments.ts";
import type { ChatAttachment } from "../composer/chat-attachments.ts";

export type ChatAttachmentBehaviorParams = {
  attachments: readonly ChatAttachment[];
  setAttachments: (attachments: ChatAttachment[]) => void;
  /**
   * The caller's own session id. The reference's store setter was keyed by it; here the
   * setter is already bound to the session, so the hook takes it for the caller's shape
   * and to discard a read that outlives it.
   */
  sessionId: string;
  /**
   * The owner's answer for intake. The reference's picker is simply disabled while a run
   * is in flight; this hook takes the same answer so a programmatic add cannot slip past
   * it. A refusal is stated by the owner instead: the overlay carries the sentence and
   * the caller's own picker is disabled, so the guard here adds nothing to say.
   */
  canAccept?: boolean | undefined;
};

/**
 * The reference's `hooks/chat-session-attachments.ts`, as a plain hook over the caller's
 * own attachment state rather than a store: read the batch, append it through the one
 * shared cap, and say in the product's own words what was refused. The per-submission
 * byte total spans the draft already on the rail, so appending to an existing draft is
 * bounded by the same budget as one pick.
 *
 * Intake is asynchronous, so a read can outlive the draft it was read for: a second pick
 * starts while the first is still reading, the reader removes an attachment, or the draft
 * is sent or cleared. Reads therefore start immediately and concurrently, while their
 * append mutations are serialized through one queue. Each turn reads the draft, session
 * and `canAccept` that exist when it applies and appends against the list the draft holds
 * then — never against the array captured when `addFiles` was called. Both caps are
 * re-checked at that turn against the current draft (a read accepted against an
 * `existingBytes` that another completion has spent must drop only its own overflow), and
 * only the overflow is reported.
 *
 * A completion from a draft that is gone is discarded instead of applied: another session,
 * an unmounted hook, a run that started while the read was in flight, or a draft that held
 * attachments when the pick began and is empty when the read lands (sent or cleared). The
 * last rule is deliberately blunt: a send/clear is indistinguishable here from the reader
 * removing the last attachment during intake, and silently dropping the pending batch (the
 * reader can pick again) is the safe failure — applying it could resurrect a file that was
 * just sent. Removing one attachment while others remain is not that case: each completion
 * appends against the current list, so the removed attachment stays removed and the newly
 * read file still lands.
 */
export function useChatAttachmentBehavior(params: ChatAttachmentBehaviorParams): {
  addFiles: (files: FileList) => void;
} {
  // The latest render's answer, for a read that lands after it: the session and
  // `canAccept` the append must obey are the ones the caller renders now.
  const latest = useRef(params);
  // The append queue's draft. Seeded from the caller's list, adopted from a render that
  // changed it (a removal, a clear, a restored draft), and advanced synchronously by each
  // append so a queued completion sees the same list before React re-renders.
  const attachments = useRef<ChatAttachment[]>([...params.attachments]);
  const renderedAttachments = useRef(params.attachments);
  // Appends run one at a time, in completion order: a read can finish while another
  // completion is still writing the draft.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);

  useEffect(() => {
    latest.current = params;
    // Adopt a draft the append queue did not write. The caller's array changes identity on
    // a store write; re-adopting the queue's own `next` would only clone what is there.
    if (params.attachments !== renderedAttachments.current) {
      renderedAttachments.current = params.attachments;
      attachments.current = [...params.attachments];
    }
  }, [params]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Whether the draft this read was accepted for no longer exists. */
  const isStale = (sessionId: string, startedWithAttachments: boolean): boolean =>
    !mounted.current ||
    latest.current.sessionId !== sessionId ||
    latest.current.canAccept === false ||
    (startedWithAttachments && attachments.current.length === 0);

  const addFiles = (files: FileList) => {
    if (!files?.length) return;
    if (params.canAccept === false) return;
    const sessionId = params.sessionId;
    // The caller's own answer when the pick started: a draft that held attachments must
    // still hold one when the read lands, or it was sent/cleared underneath the read.
    const startedWithAttachments = params.attachments.length > 0;
    const existingBytes = params.attachments.reduce(
      (total, attachment) => total + attachmentPayloadBytes(attachment),
      0,
    );
    void readFilesAsAttachments(files, { existingBytes }).then((result) => {
      if (isStale(sessionId, startedWithAttachments)) return;
      queue.current = queue.current.then(() => {
        // Recheck at the append: the draft may have moved between the read and this turn.
        if (isStale(sessionId, startedWithAttachments)) return;
        const { next, dropped } = appendAttachmentsWithinBudget(
          attachments.current,
          result.accepted,
        );
        // Move the queue's draft before React re-renders, so the next completion appends
        // to this list rather than to a draft the render has not caught up to yet.
        attachments.current = next;
        latest.current.setAttachments(next);
        for (const reject of result.rejected) {
          toast.error(`${reject.name}: ${reject.reason}`);
        }
        if (dropped.length > 0) {
          toast.error(
            `Attachment limit reached: ${dropped.length} file${dropped.length === 1 ? "" : "s"} not added`,
          );
        }
      });
    });
  };
  return { addFiles };
}
