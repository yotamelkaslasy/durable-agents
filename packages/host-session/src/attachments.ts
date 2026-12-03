import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_TEXT_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
  type SubmitAttachment,
} from "@durable-agents/contracts";
import type { UserInput } from "@earendil-works/pi-durable";
import { AttachmentLimitError } from "./errors.js";

/** Standard padded base64: the only encoding the wire declares for image data. */
function isStrictBase64(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0) return false;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
  // The round trip rejects a non-canonical tail such as "AAA" or embedded whitespace.
  return Buffer.from(value, "base64").toString("base64") === value;
}

/** Integer KB, the unit the page's own cap reasons use. */
function kb(value: number): string {
  return (value / 1024).toFixed(0);
}

/** The reference's rejection phrasing, with the file named the way the rail's toast names it. */
function tooLarge(name: string, bytes: number, limit: number): AttachmentLimitError {
  return new AttachmentLimitError(`${name}: too large (${kb(bytes)}KB > ${kb(limit)}KB limit)`);
}

/** The page's per-submission budget, re-checked on the same decoded bytes the page counted. */
function totalTooLarge(bytes: number): AttachmentLimitError {
  return new AttachmentLimitError(
    `Attachments too large: ${kb(bytes)}KB total > ${kb(ATTACHMENT_MAX_TOTAL_BYTES)}KB limit`,
  );
}

/**
 * The page's caps are a courtesy; the host enforces them again so a submission is
 * all-or-nothing. Throws before the title or the entry is written.
 */
function assertAttachmentsAllowed(attachments: readonly SubmitAttachment[]): void {
  if (attachments.length > ATTACHMENT_MAX_FILES) {
    throw new AttachmentLimitError(
      `Attachment limit reached: ${attachments.length} files (limit ${ATTACHMENT_MAX_FILES})`,
    );
  }
  let totalBytes = 0;
  for (const attachment of attachments) {
    const name = attachment.name.trim();
    if (name.length === 0) throw new AttachmentLimitError("Attachment name must not be empty");
    if (attachment.kind === "image") {
      // The contract splits attachments by MIME, and the wire declares base64 image
      // data; a hand-built call can satisfy the shape while lying about either, so
      // both are re-checked before anything is written.
      if (!attachment.mimeType.trim().toLowerCase().startsWith("image/")) {
        throw new AttachmentLimitError(`Unsupported image type: ${attachment.mimeType}`);
      }
      if (!isStrictBase64(attachment.data)) {
        throw new AttachmentLimitError(`Image data is not base64: ${name}`);
      }
      const bytes = Buffer.from(attachment.data, "base64").length;
      if (bytes > ATTACHMENT_MAX_IMAGE_BYTES)
        throw tooLarge(name, bytes, ATTACHMENT_MAX_IMAGE_BYTES);
      totalBytes += bytes;
      continue;
    }
    if (attachment.kind === "text") {
      const bytes = Buffer.byteLength(attachment.text, "utf8");
      if (bytes > ATTACHMENT_MAX_TEXT_BYTES) throw tooLarge(name, bytes, ATTACHMENT_MAX_TEXT_BYTES);
      totalBytes += bytes;
      continue;
    }
    // The wire validates the shape; this is defence in depth for a hand-built call.
    const unsupported = attachment as { readonly kind?: unknown };
    throw new AttachmentLimitError(`Unsupported attachment kind: ${String(unsupported.kind)}`);
  }
  // The page's second cap: the decoded bytes of the whole submission, images and text
  // together. Checked last so a single over-limit file still gets its own file-level reason.
  if (totalBytes > ATTACHMENT_MAX_TOTAL_BYTES) throw totalTooLarge(totalBytes);
}

/**
 * The reference's own fold (chat-attachments.ts:43-45, :57-58): the reader's text
 * first, then one part per attachment — a fenced `Attached file:` block for text,
 * a label plus the image part for an image. With no attachments the content stays
 * the plain string it has always been.
 */
function foldAttachments(text: string, attachments: readonly SubmitAttachment[]): UserInput {
  if (attachments.length === 0) return text;
  const parts: Exclude<UserInput, string> = [];
  if (text.length > 0) parts.push({ type: "text", text });
  for (const attachment of attachments) {
    if (attachment.kind === "image") {
      parts.push({ type: "text", text: `Attached image: ${attachment.name}` });
      parts.push({ type: "image", data: attachment.data, mimeType: attachment.mimeType });
      continue;
    }
    parts.push({
      type: "text",
      text: `Attached file: ${attachment.name}\n\`\`\`\n${attachment.text}\n\`\`\``,
    });
  }
  return parts;
}

/**
 * One submission's user input: attachments validated against the host caps, then
 * folded into the message the run reads.
 */
export function inputOf(text: string, attachments: readonly SubmitAttachment[]): UserInput {
  assertAttachmentsAllowed(attachments);
  return foldAttachments(text, attachments);
}
