/**
 * Replay measurement vocabulary. The committed log is the source; this state is
 * a fold of it, not a second ledger.
 */

/** One tool declaration on a request envelope, compared in log order. */
export interface MeterTool {
  readonly name: string;
  readonly description?: string;
  readonly parameters?: unknown;
}

/**
 * The route a request was priced under. Empty tools are absent, matching a
 * request built with no declarations.
 */
export interface MeterHeader {
  readonly provider: string;
  readonly modelId: string;
  readonly tools?: readonly MeterTool[];
}

/** Disjoint provider usage buckets. Reasoning stays inside `output`. */
export interface MeterUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

/** One image occurrence. `data` is never priced: the route owns visual tokens. */
export interface MeterImage {
  readonly mimeType: string;
  readonly offloaded?: true;
}

/** One file occurrence, priced as the handle text the route would send. */
export interface MeterFile {
  readonly name: string;
  readonly bytes: number;
}

export type MeterBlock =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "reasoning"; readonly text: string }
  | { readonly type: "tool-call"; readonly name: string; readonly arguments: string }
  | { readonly type: "image"; readonly mimeType: string; readonly offloaded?: true }
  | { readonly type: "file"; readonly name: string; readonly bytes: number };

export type MeterMessage =
  | { readonly role: "system"; readonly text: string }
  | { readonly role: "user" | "assistant" | "tool"; readonly blocks: readonly MeterBlock[] };

/** The baseline a signed surface delta is applied to. */
export type TokenMeasurementBaseline =
  | { readonly kind: "none"; readonly tokens: 0 }
  | { readonly kind: "estimated"; readonly tokens: number }
  | { readonly kind: "usage"; readonly tokens: number; readonly usage: MeterUsage };

/** One priced node. `tokens` is the route price; `heuristicTokens` is route-independent. */
export interface TokenSurfaceNode {
  readonly id: string;
  readonly tokens: number;
  readonly heuristicTokens: number;
}

/**
 * Detached pressure snapshot at one consumed-log revision. `totalTokens` is
 * request-and-response pressure. `surfaceTokens` is the route-priced surface
 * and equals the sum of `nodes[].tokens`.
 */
export interface TokenMeasurement {
  readonly logRevision: number;
  readonly baseline: TokenMeasurementBaseline;
  readonly surfaceDeltaTokens: number;
  readonly totalTokens: number;
  readonly surfaceTokens: number;
  readonly nodes: readonly TokenSurfaceNode[];
}

/** One durable event the fold understands. A malformed event throws before any mutation. */
export type MeterEvent =
  | { readonly type: "header"; readonly header: MeterHeader }
  | { readonly type: "append"; readonly id: string; readonly message: MeterMessage }
  | {
      readonly type: "replace";
      readonly id: string;
      readonly startId: string;
      readonly endId: string;
      readonly message: MeterMessage | null;
    }
  | {
      readonly type: "assistant";
      readonly id: string;
      readonly message: MeterMessage;
      readonly usage?: MeterUsage;
    }
  | {
      readonly type: "image-offload";
      readonly targets: readonly {
        readonly id: string;
        readonly imageIndexes: readonly number[];
      }[];
    };

/** Declared visual-token pricing for one route. Absent means the fixed heuristic. */
export interface RouteImagePrice {
  readonly visualTokens: number;
  readonly text: string;
}

export interface RoutePricing {
  readonly priceImages?: (images: readonly MeterImage[]) => readonly RouteImagePrice[];
  readonly fileText?: (file: MeterFile) => string;
}
