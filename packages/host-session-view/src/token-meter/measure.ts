/**
 * Replay-aware request and surface measurement.
 *
 * Each call folds the durable event log to one revision, then reads a detached
 * snapshot. Provider usage anchors that snapshot only when the canonical
 * envelope matches and the reported total is at least the route-priced cost of
 * the same call; otherwise the envelope and surface are estimated. The fold is
 * not written back: the log remains the only source.
 */

import { estimateMessage, estimateToolsTokens } from "./estimate.js";
import { nodeFromMessage, priceSurface, type MeterSurfaceNode } from "./route-pricing.js";
import type {
  MeterEvent,
  MeterHeader,
  MeterMessage,
  MeterTool,
  MeterUsage,
  RoutePricing,
  TokenMeasurement,
  TokenMeasurementBaseline,
} from "./types.js";

/** Isolated replay cursor. Discarding it loses nothing the log does not still hold. */
export interface MeterState {
  readonly consumed: number;
  readonly header: MeterHeader | undefined;
  readonly surface: readonly MeterSurfaceNode[];
  readonly anchor: MeasurementAnchor | undefined;
  /** Last nonempty system render, restored when a head marker shadowed it. */
  readonly lastSystem: MeterMessage | undefined;
}

interface MeasurementAnchor {
  readonly header: MeterHeader | undefined;
  readonly nodes: readonly MeterSurfaceNode[];
  readonly assistantTokens: number;
  readonly usage: MeterUsage | undefined;
}

/** What one read prices: the effective request envelope and the project route. */
export interface MeasureReadOptions {
  /** Effective envelope for this read. The node set still describes the folded log. */
  readonly requestHeader?: MeterHeader;
  readonly pricing?: RoutePricing;
}

export interface MeasureOptions extends MeasureReadOptions {
  /** Prefix fold from an earlier read of the same append-only log. */
  readonly state?: MeterState;
}

export function emptyMeterState(): MeterState {
  return { consumed: 0, header: undefined, surface: [], anchor: undefined, lastSystem: undefined };
}

/** Canonical envelope: an empty tool list is absent, and tool objects omit empty fields. */
function canonicalHeader(header: MeterHeader): MeterHeader {
  const tools = header.tools?.map(canonicalTool) ?? [];
  return {
    provider: header.provider,
    modelId: header.modelId,
    ...(tools.length === 0 ? {} : { tools }),
  };
}

function headerEquals(left: MeterHeader, right: MeterHeader): boolean {
  if (left.provider !== right.provider || left.modelId !== right.modelId) return false;
  const leftTools = left.tools ?? [];
  const rightTools = right.tools ?? [];
  if (leftTools.length !== rightTools.length) return false;
  return leftTools.every(
    (tool, index) => JSON.stringify(tool) === JSON.stringify(rightTools[index]),
  );
}

/**
 * Fold `events` through its tail and read one measurement. A throw leaves
 * `options.state` untouched. Passing a longer prefix of the same log continues
 * the cursor; a shorter log fails loud.
 */
export function measureLog(
  events: readonly MeterEvent[],
  options: MeasureOptions = {},
): { readonly measurement: TokenMeasurement; readonly state: MeterState } {
  const state = fold(events, options.state ?? emptyMeterState());
  return { measurement: readMeterState(state, options), state };
}

/**
 * Read one measurement from a cursor already folded through its log. The cursor is
 * not replayed, cloned or stored, so this is the cheap read a caller makes with a
 * different request envelope.
 */
export function readMeterState(
  state: MeterState,
  options: MeasureReadOptions = {},
): TokenMeasurement {
  return readMeasurement(state, options.requestHeader, options.pricing);
}

/**
 * Fold events appended after the cursor. `events` is the continuation of the
 * cursor's log, not the whole log: nothing is replayed, and `consumed` advances
 * past each given event. A throw leaves `previous` untouched (the fold only ever
 * builds new state, never mutates the cursor).
 */
export function foldAppendedEvents(
  events: readonly MeterEvent[],
  previous: MeterState,
): MeterState {
  let state = previous;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined) {
      throw new Error(`token meter: missing appended event at index ${index}`);
    }
    state = foldEvent(state, event);
    state = { ...state, consumed: previous.consumed + index + 1 };
  }
  return state;
}

function fold(events: readonly MeterEvent[], previous: MeterState): MeterState {
  if (previous.consumed > events.length) {
    throw new Error(
      `token meter: replay cursor ${previous.consumed} is past the log tail ${events.length}`,
    );
  }
  // A cold replay owns every array it builds, so it may push/splice in place. A
  // continuation must not clone (or mutate) the cursor it was handed: it stays on the
  // immutable per-event fold.
  if (isEmptyState(previous)) return replayCold(events);
  let state = cloneState(previous);
  for (let index = state.consumed; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined) {
      throw new Error(`token meter: missing event at index ${index}`);
    }
    state = foldEvent(state, event);
    state = { ...state, consumed: index + 1 };
  }
  return state;
}

/** True for `emptyMeterState()`: the cursor holds nothing a replay could not rebuild. */
function isEmptyState(state: MeterState): boolean {
  return (
    state.consumed === 0 &&
    state.header === undefined &&
    state.anchor === undefined &&
    state.lastSystem === undefined &&
    state.surface.length === 0
  );
}

/**
 * The newest assistant anchor while its surface prefix is still only referenced by the
 * replay. `nodes` is materialized lazily: appends never change the recorded prefix, so
 * the slice is taken once at the end; a replace or offload can rewrite it, so those rare
 * events pin it before they run.
 */
interface PendingAnchor {
  readonly header: MeterHeader | undefined;
  readonly surfaceLength: number;
  readonly assistantTokens: number;
  readonly usage: MeterUsage | undefined;
  nodes: readonly MeterSurfaceNode[] | undefined;
}

/**
 * Fold a whole log from the empty cursor in one linear pass. The old fold copied the
 * surface per event (`[...surface, node]`), which is O(n^2) over a cold 6k-entry replay;
 * this replay owns its arrays, so it pushes and splices in place and builds the same
 * `MeterState` in O(n). The public state shape is unchanged.
 */
function replayCold(events: readonly MeterEvent[]): MeterState {
  const surface: MeterSurfaceNode[] = [];
  let header: MeterHeader | undefined;
  let lastSystem: MeterMessage | undefined;
  let anchor: PendingAnchor | undefined;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined) {
      throw new Error(`token meter: missing event at index ${index}`);
    }
    switch (event.type) {
      case "header":
        header = canonicalHeader(event.header);
        break;
      case "append": {
        const node = nodeFromMessage(event.id, event.message);
        surface.push(node);
        if (node.system && event.message.role === "system") lastSystem = event.message;
        break;
      }
      case "assistant":
        // The anchor's nodes are the surface before this message, priced separately as
        // `assistantTokens`; keep only the prefix length until the fold finishes.
        anchor = {
          header,
          surfaceLength: surface.length,
          assistantTokens: estimateMessage(event.message),
          usage: event.usage !== undefined && header !== undefined ? event.usage : undefined,
          nodes: undefined,
        };
        surface.push(nodeFromMessage(event.id, event.message));
        break;
      case "replace": {
        anchor = snapshotAnchor(anchor, surface);
        // Mirrors `commitReplace` for the owned array.
        const startIdx = surface.findIndex((node) => node.id === event.startId);
        const endIdx = surface.findIndex((node) => node.id === event.endId);
        if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) {
          throw new Error(
            `token meter: replace at ${event.id} has invalid current range ${event.startId}-${event.endId}`,
          );
        }
        const node = nodeFromMessage(event.id, event.message);
        surface.splice(startIdx, endIdx - startIdx + 1, node);
        if (node.system && event.message?.role === "system") lastSystem = event.message;
        break;
      }
      case "image-offload":
        anchor = snapshotAnchor(anchor, surface);
        applyOffloadInPlace(surface, event);
        break;
      default:
        assertNever(event);
    }
  }
  return {
    consumed: events.length,
    header,
    surface,
    anchor: anchor === undefined ? undefined : materializeAnchor(anchor, surface),
    lastSystem,
  };
}

/** Pin the pending anchor's nodes before an event rewrites the surface they index. */
function snapshotAnchor(
  anchor: PendingAnchor | undefined,
  surface: readonly MeterSurfaceNode[],
): PendingAnchor | undefined {
  if (anchor === undefined || anchor.nodes !== undefined) return anchor;
  return { ...anchor, nodes: surface.slice(0, anchor.surfaceLength) };
}

/** The detached anchor the public state carries, materialized once per cold fold. */
function materializeAnchor(
  anchor: PendingAnchor,
  surface: readonly MeterSurfaceNode[],
): MeasurementAnchor {
  return {
    header: anchor.header,
    nodes: anchor.nodes ?? surface.slice(0, anchor.surfaceLength),
    assistantTokens: anchor.assistantTokens,
    usage: anchor.usage,
  };
}

/** `applyOffload` for the mutable replay: only the touched nodes grow new objects. */
function applyOffloadInPlace(
  surface: MeterSurfaceNode[],
  event: Extract<MeterEvent, { type: "image-offload" }>,
): void {
  const targets = new Map(event.targets.map((target) => [target.id, new Set(target.imageIndexes)]));
  for (let position = 0; position < surface.length; position += 1) {
    const node = surface[position];
    if (node === undefined) continue;
    const indexes = targets.get(node.id);
    if (indexes === undefined) continue;
    for (const index of indexes) {
      if (index < 0 || index >= node.images.length) {
        throw new Error(
          `token meter: image/offload at ${node.id} names image ${index}, but the node has ${node.images.length}`,
        );
      }
    }
    surface[position] = {
      ...node,
      images: node.images.map((image, index) =>
        indexes.has(index) ? { ...image, offloaded: true as const } : image,
      ),
    };
  }
}

function foldEvent(state: MeterState, event: MeterEvent): MeterState {
  switch (event.type) {
    case "header":
      return { ...state, header: canonicalHeader(event.header) };
    case "image-offload":
      return { ...state, surface: applyOffload(state.surface, event) };
    case "append":
      return commitAppend(state, event.id, event.message);
    case "assistant":
      return commitAssistant(state, event);
    case "replace":
      return commitReplace(state, event);
    default:
      return assertNever(event);
  }
}

function commitAppend(state: MeterState, id: string, message: MeterMessage): MeterState {
  const node = nodeFromMessage(id, message);
  return {
    ...state,
    surface: [...state.surface, node],
    lastSystem: node.system && message.role === "system" ? message : state.lastSystem,
  };
}

function commitAssistant(
  state: MeterState,
  event: Extract<MeterEvent, { type: "assistant" }>,
): MeterState {
  const node = nodeFromMessage(event.id, event.message);
  const usage = event.usage;
  const anchor: MeasurementAnchor = {
    header: state.header,
    nodes: state.surface,
    assistantTokens: estimateMessage(event.message),
    usage: usage !== undefined && state.header !== undefined ? usage : undefined,
  };
  return { ...state, surface: [...state.surface, node], anchor };
}

function commitReplace(
  state: MeterState,
  event: Extract<MeterEvent, { type: "replace" }>,
): MeterState {
  const startIdx = state.surface.findIndex((node) => node.id === event.startId);
  const endIdx = state.surface.findIndex((node) => node.id === event.endId);
  if (startIdx === -1 || endIdx === -1 || startIdx > endIdx) {
    throw new Error(
      `token meter: replace at ${event.id} has invalid current range ${event.startId}-${event.endId}`,
    );
  }
  const node = nodeFromMessage(event.id, event.message);
  const surface = [...state.surface.slice(0, startIdx), node, ...state.surface.slice(endIdx + 1)];
  return {
    ...state,
    surface,
    lastSystem: node.system && event.message?.role === "system" ? event.message : state.lastSystem,
  };
}

function applyOffload(
  surface: readonly MeterSurfaceNode[],
  event: Extract<MeterEvent, { type: "image-offload" }>,
): MeterSurfaceNode[] {
  const targets = new Map(event.targets.map((target) => [target.id, new Set(target.imageIndexes)]));
  return surface.map((node) => {
    const indexes = targets.get(node.id);
    if (indexes === undefined) return node;
    for (const index of indexes) {
      if (index < 0 || index >= node.images.length) {
        throw new Error(
          `token meter: image/offload at ${node.id} names image ${index}, but the node has ${node.images.length}`,
        );
      }
    }
    return {
      ...node,
      images: node.images.map((image, index) =>
        indexes.has(index) ? { ...image, offloaded: true as const } : image,
      ),
    };
  });
}

function readMeasurement(
  state: MeterState,
  requestHeader: MeterHeader | undefined,
  pricing: RoutePricing | undefined,
): TokenMeasurement {
  const header = requestHeader === undefined ? state.header : canonicalHeader(requestHeader);
  const surfaceNodes = withBaselineSystem(state);
  const surface = priceSurface(surfaceNodes, pricing);
  const anchor = state.anchor;
  const { baseline, surfaceDeltaTokens } = baselineOf(
    header,
    surface.surfaceTokens,
    anchor,
    pricing,
  );
  return {
    logRevision: state.consumed,
    baseline,
    surfaceDeltaTokens,
    totalTokens: Math.max(0, baseline.tokens + surfaceDeltaTokens),
    surfaceTokens: surface.surfaceTokens,
    nodes: surface.nodes,
  };
}

/**
 * A head marker drops the recorded system render, and the next request
 * re-renders it. Restore that render so the measurement prices the request,
 * not the shadowed prefix. The fold itself stays a reading of the log.
 */
function withBaselineSystem(state: MeterState): readonly MeterSurfaceNode[] {
  if (state.surface.some((node) => node.system)) return state.surface;
  if (state.lastSystem === undefined || state.lastSystem.role !== "system") return state.surface;
  return [nodeFromMessage("baseline-system", state.lastSystem), ...state.surface];
}

function baselineOf(
  header: MeterHeader | undefined,
  surfaceTokens: number,
  anchor: MeasurementAnchor | undefined,
  pricing: RoutePricing | undefined,
): { readonly baseline: TokenMeasurementBaseline; readonly surfaceDeltaTokens: number } {
  if (anchor !== undefined && optionalHeaderEquals(anchor.header, header)) {
    const anchorSurfaceTokens =
      priceSurface(anchor.nodes, pricing).surfaceTokens + anchor.assistantTokens;
    const estimatedAnchorTokens = estimateToolsTokens(header) + anchorSurfaceTokens;
    const usage = anchor.usage;
    const baseline: TokenMeasurementBaseline =
      usage !== undefined && usageTokens(usage) >= estimatedAnchorTokens
        ? { kind: "usage", tokens: usageTokens(usage), usage }
        : { kind: "estimated", tokens: estimatedAnchorTokens };
    return { baseline, surfaceDeltaTokens: surfaceTokens - anchorSurfaceTokens };
  }
  if (header === undefined && surfaceTokens === 0) {
    return { baseline: { kind: "none", tokens: 0 }, surfaceDeltaTokens: 0 };
  }
  return {
    baseline: { kind: "estimated", tokens: estimateToolsTokens(header) + surfaceTokens },
    surfaceDeltaTokens: 0,
  };
}

function optionalHeaderEquals(
  left: MeterHeader | undefined,
  right: MeterHeader | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return headerEquals(left, right);
}

function usageTokens(usage: MeterUsage): number {
  return usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
}

function canonicalTool(tool: MeterTool): MeterTool {
  return {
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    ...(tool.parameters === undefined ? {} : { parameters: tool.parameters }),
  };
}

function cloneState(state: MeterState): MeterState {
  return {
    consumed: state.consumed,
    header: state.header,
    surface: state.surface.map(cloneNode),
    anchor:
      state.anchor === undefined
        ? undefined
        : { ...state.anchor, nodes: state.anchor.nodes.map(cloneNode) },
    lastSystem: state.lastSystem,
  };
}

function cloneNode(node: MeterSurfaceNode): MeterSurfaceNode {
  return { ...node, images: node.images.map((image) => ({ ...image })), files: [...node.files] };
}

function assertNever(value: never): never {
  throw new Error(`token meter: unknown event ${JSON.stringify(value)}`);
}
