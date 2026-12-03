/**
 * The model-visible text of one committed model message, structurally. Both the time
 * reading and the session-reference dedupe need the same extraction; this is its one
 * home rather than a copy per producer.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Every text block of one message's content, joined the way upstream joins them. A string
 * content is returned as itself; a non-text or malformed content is empty.
 */
export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block) => {
      if (!isRecord(block) || block["type"] !== "text" || typeof block["text"] !== "string") {
        return [];
      }
      return [block["text"]];
    })
    .join("\n");
}

/**
 * The exact text of one user-role model message, or undefined when it is not a user
 * message or carries anything but text. Text blocks are concatenated without a
 * separator, so the extracted text is what a writer committed as one string.
 */
export function userMessageText(message: {
  readonly role: string;
  readonly content?: unknown;
}): string | undefined {
  if (message.role !== "user") return undefined;
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  const texts: string[] = [];
  for (const part of content) {
    if (!isRecord(part)) return undefined;
    if (part["type"] !== "text" || typeof part["text"] !== "string") return undefined;
    texts.push(part["text"]);
  }
  return texts.join("");
}
