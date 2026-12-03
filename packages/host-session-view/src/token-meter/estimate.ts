/**
 * Fixed-density heuristic shared by `measure` and route pricing, so both price
 * the same text to the same number. Four characters per token, plus block and
 * role overhead. CJK and JSON schemas underprice; the provider anchor carries
 * that error when usage is reused.
 */

import type { MeterBlock, MeterHeader, MeterMessage } from "./types.js";

const CHARS_PER_TOKEN = 4;
const BLOCK_OVERHEAD = 4;
const ROLE_OVERHEAD = 4;

function textTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Structural price of one image reference. Payload bytes are not part of it. */
export function estimateImageStructure(mimeType: string): number {
  return BLOCK_OVERHEAD + textTokens(JSON.stringify({ type: "image", mimeType }));
}

/** Structural price of one file block, replaced when the route projects handle text. */
export function estimateFileStructure(name: string, bytes: number): number {
  return BLOCK_OVERHEAD + textTokens(JSON.stringify({ type: "file", name, bytes }));
}

/** Price content blocks under the fixed heuristic. */
function estimateBlocks(blocks: readonly MeterBlock[]): number {
  let tokens = 0;
  for (const block of blocks) {
    switch (block.type) {
      case "text":
      case "reasoning":
        tokens += textTokens(block.text) + BLOCK_OVERHEAD;
        break;
      case "tool-call":
        tokens += textTokens(block.name) + textTokens(block.arguments) + BLOCK_OVERHEAD;
        break;
      case "image":
        tokens += estimateImageStructure(block.mimeType);
        break;
      case "file":
        tokens += estimateFileStructure(block.name, block.bytes);
        break;
      default:
        assertNever(block);
    }
  }
  return tokens;
}

/** Price one message. A system message is text density plus role framing, with no block overhead. */
export function estimateMessage(message: MeterMessage): number {
  if (message.role === "system") {
    if (message.text.length === 0) return 0;
    return textTokens(message.text) + ROLE_OVERHEAD;
  }
  return estimateBlocks(message.blocks) + ROLE_OVERHEAD;
}

/** Price the tool-schema part of an envelope. Zero when the envelope is absent or empty. */
export function estimateToolsTokens(header: MeterHeader | undefined): number {
  if (header?.tools === undefined || header.tools.length === 0) return 0;
  return textTokens(JSON.stringify(header.tools)) + BLOCK_OVERHEAD;
}

/** Price one text block the way an image or file handle is added back after a structural subtraction. */
export function estimateHandleText(text: string): number {
  return estimateBlocks([{ type: "text", text }]);
}

function assertNever(value: never): never {
  throw new Error(`token meter: unknown block ${JSON.stringify(value)}`);
}
