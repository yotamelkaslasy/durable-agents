/**
 * Request-projected surface pricing. Image and file structural heuristics are
 * replaced by the representation the routed model is sent. A route that
 * declares nothing keeps the fixed heuristic.
 */

import {
  estimateFileStructure,
  estimateHandleText,
  estimateImageStructure,
  estimateMessage,
} from "./estimate.js";
import type {
  MeterFile,
  MeterImage,
  MeterMessage,
  RouteImagePrice,
  RoutePricing,
  TokenSurfaceNode,
} from "./types.js";

/** One fold node: public prices plus the attachment facts route pricing replaces. */
export interface MeterSurfaceNode {
  readonly id: string;
  readonly heuristicTokens: number;
  readonly imageStructuralTokens: number;
  readonly fileStructuralTokens: number;
  readonly images: readonly MeterImage[];
  readonly files: readonly MeterFile[];
  /** True for a nonempty system prompt, so a shadowed render can be restored. */
  readonly system: boolean;
}

export interface PricedSurface {
  readonly nodes: TokenSurfaceNode[];
  readonly surfaceTokens: number;
}

/** Build one fold node from a message. A null message is an empty replacement. */
export function nodeFromMessage(id: string, message: MeterMessage | null): MeterSurfaceNode {
  if (message === null || (message.role === "system" && message.text.length === 0)) {
    return emptyNode(id);
  }
  if (message.role === "system") {
    return {
      id,
      heuristicTokens: estimateMessage(message),
      imageStructuralTokens: 0,
      fileStructuralTokens: 0,
      images: [],
      files: [],
      system: true,
    };
  }
  const images: MeterImage[] = [];
  const files: MeterFile[] = [];
  let imageStructuralTokens = 0;
  let fileStructuralTokens = 0;
  for (const block of message.blocks) {
    if (block.type === "image") {
      const image: MeterImage = { mimeType: block.mimeType };
      if (block.offloaded === true) images.push({ ...image, offloaded: true });
      else images.push(image);
      imageStructuralTokens += estimateImageStructure(block.mimeType);
    } else if (block.type === "file") {
      files.push({ name: block.name, bytes: block.bytes });
      fileStructuralTokens += estimateFileStructure(block.name, block.bytes);
    }
  }
  return {
    id,
    heuristicTokens: estimateMessage(message),
    imageStructuralTokens,
    fileStructuralTokens,
    images,
    files,
    system: false,
  };
}

/**
 * Price one ordered surface under a route. A pricing answer whose length
 * disagrees with the occurrences it was asked about fails loud: a short
 * answer would silently misprice the tail.
 */
export function priceSurface(
  nodes: readonly MeterSurfaceNode[],
  pricing: RoutePricing | undefined,
): PricedSurface {
  const images = pricing?.priceImages === undefined ? [] : nodes.flatMap((node) => node.images);
  const priceFiles = pricing?.fileText !== undefined && nodes.some((node) => node.files.length > 0);
  if ((pricing?.priceImages === undefined || images.length === 0) && !priceFiles) {
    return heuristicSurface(nodes);
  }
  const prices = imagePrices(pricing, images);
  let cursor = 0;
  let surfaceTokens = 0;
  const publicNodes = nodes.map((node) => {
    const priced = priceNode(node, pricing, prices, cursor);
    cursor = priced.cursor;
    surfaceTokens += priced.tokens;
    return {
      id: node.id,
      tokens: priced.tokens,
      heuristicTokens: node.heuristicTokens,
    };
  });
  return { nodes: publicNodes, surfaceTokens };
}

function imagePrices(
  pricing: RoutePricing | undefined,
  images: readonly MeterImage[],
): readonly RouteImagePrice[] {
  if (pricing?.priceImages === undefined) return [];
  const prices = pricing.priceImages(images);
  if (prices.length !== images.length) {
    throw new Error(
      `token meter: route image pricing answered ${prices.length} prices for ${images.length} occurrences`,
    );
  }
  return prices;
}

function priceNode(
  node: MeterSurfaceNode,
  pricing: RoutePricing | undefined,
  prices: readonly RouteImagePrice[],
  cursor: number,
): { readonly tokens: number; readonly cursor: number } {
  let tokens = node.heuristicTokens;
  const fileText = pricing?.fileText;
  if (fileText !== undefined && node.files.length > 0) {
    tokens -= node.fileStructuralTokens;
    for (const file of node.files) tokens += estimateHandleText(fileText(file));
  }
  if (pricing?.priceImages === undefined || node.images.length === 0) return { tokens, cursor };
  tokens -= node.imageStructuralTokens;
  let next = cursor;
  for (let occurrence = 0; occurrence < node.images.length; occurrence += 1) {
    const price = prices[next];
    if (price === undefined) {
      throw new Error(`token meter: route image pricing has no price at occurrence ${next}`);
    }
    next += 1;
    tokens += price.visualTokens + estimateHandleText(price.text);
  }
  return { tokens, cursor: next };
}

function heuristicSurface(nodes: readonly MeterSurfaceNode[]): PricedSurface {
  let surfaceTokens = 0;
  const publicNodes = nodes.map((node) => {
    surfaceTokens += node.heuristicTokens;
    return { id: node.id, tokens: node.heuristicTokens, heuristicTokens: node.heuristicTokens };
  });
  return { nodes: publicNodes, surfaceTokens };
}

function emptyNode(id: string): MeterSurfaceNode {
  return {
    id,
    heuristicTokens: 0,
    imageStructuralTokens: 0,
    fileStructuralTokens: 0,
    images: [],
    files: [],
    system: false,
  };
}
