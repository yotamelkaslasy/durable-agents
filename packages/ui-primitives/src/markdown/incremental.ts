import type { Code, Root, RootContent } from "mdast";

const UNSTABLE_TAIL_BLOCKS = 2;

export interface PositionedBlock {
  readonly node: RootContent;
  readonly key: number;
}

export interface IncrementalBlocks {
  readonly frozen: readonly PositionedBlock[];
  readonly tail: readonly PositionedBlock[];
  readonly generation: number;
}

function blockKey(node: RootContent, base: number, index: number): number {
  const offset = node.position?.start.offset;
  return offset === undefined ? -(index + 1) : base + offset;
}

interface OpenFenceState {
  readonly marker: "`" | "~";
  readonly markerLength: number;
  readonly syntheticPrefix: string;
  readonly codeIndex: number;
  readonly frozen: readonly PositionedBlock[];
  readonly tail: readonly PositionedBlock[];
  readonly pendingStart: number;
  readonly valuePrefix: string;
  readonly end: { readonly line: number; readonly column: number; readonly offset: number };
  readonly endedWithCarriageReturn: boolean;
}

function lineTerminatorEnd(text: string, start: number): number | undefined {
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\n") return index + 1;
    if (char === "\r") return text[index + 1] === "\n" ? index + 2 : index + 1;
  }
  return undefined;
}

function committableLinePrefixLength(text: string): number {
  let previousEnd = 0;
  let end = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\n") {
      previousEnd = end;
      end = index + 1;
      continue;
    }
    if (char !== "\r" || index + 1 >= text.length) continue;
    if (text[index + 1] === "\n") index += 1;
    previousEnd = end;
    end = index + 1;
  }
  return previousEnd;
}

function trailingLineTerminator(text: string): "\n" | "\r" | "\r\n" {
  return text.endsWith("\r\n") ? "\r\n" : text.endsWith("\r") ? "\r" : "\n";
}

function containsClosingFence(text: string, marker: "`" | "~", markerLength: number): boolean {
  let start = 0;
  while (start <= text.length) {
    let end = start;
    while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end += 1;
    const line = text.slice(start, end);
    let indent = 0;
    while (indent < 3 && line[indent] === " ") indent += 1;
    let run = indent;
    while (line[run] === marker) run += 1;
    if (run - indent >= markerLength && /^[ \t]*$/.test(line.slice(run))) return true;
    if (end === text.length) return false;
    start = text[end] === "\r" && text[end + 1] === "\n" ? end + 2 : end + 1;
  }
  return false;
}

function advancePoint(
  point: OpenFenceState["end"],
  appended: string,
  precededByCarriageReturn: boolean,
): OpenFenceState["end"] {
  let line = point.line;
  let column = point.column;
  let afterCarriageReturn = precededByCarriageReturn;
  for (const char of appended) {
    if (char === "\n") {
      if (!afterCarriageReturn) line += 1;
      column = 1;
      afterCarriageReturn = false;
      continue;
    }
    if (char === "\r") {
      line += 1;
      column = 1;
      afterCarriageReturn = true;
      continue;
    }
    column += 1;
    afterCarriageReturn = false;
  }
  return { line, column, offset: point.offset + appended.length };
}

export class IncrementalMarkdownParser {
  private prevText = "";
  private tailStart = 0;
  private frozen: PositionedBlock[] = [];
  private generation = 0;
  private cached: IncrementalBlocks | null = null;
  private openFence: OpenFenceState | null = null;

  constructor(private readonly parse: (text: string) => Root) {}

  private fenceValue(
    state: Pick<OpenFenceState, "syntheticPrefix">,
    text: string,
  ): string | undefined {
    const root = this.parse(`${state.syntheticPrefix}${text}`);
    if (root.children.length !== 1) return undefined;
    const node = root.children[0] as RootContent;
    return node.type === "code" ? node.value : undefined;
  }

  private openFenceState(
    text: string,
    base: number,
    tail: readonly PositionedBlock[],
    frozen: readonly PositionedBlock[],
  ): OpenFenceState | null {
    const codeIndex = tail.length - 1;
    const block = tail[codeIndex];
    if (block?.node.type !== "code") return null;
    const node = block.node;
    const startOffset = node.position?.start.offset;
    const end = node.position?.end;
    if (startOffset === undefined || end?.offset === undefined) return null;
    if (base + end.offset !== text.length) return null;
    const source = text.slice(base);
    const previousLf = source.lastIndexOf("\n", startOffset - 1);
    const previousCr = source.lastIndexOf("\r", startOffset - 1);
    const lineStart = Math.max(previousLf, previousCr) + 1;
    const terminatorEnd = lineTerminatorEnd(source, startOffset);
    if (terminatorEnd === undefined) return null;
    if (terminatorEnd === source.length && source.endsWith("\r")) return null;
    const openingLine = source.slice(lineStart, terminatorEnd).replace(/[\r\n]+$/, "");
    const opening = /^( {0,3})(`{3,}|~{3,})/.exec(openingLine);
    if (opening === null) return null;
    const indent = opening[1] as string;
    const run = opening[2] as string;
    if (lineStart + indent.length !== startOffset) return null;
    const marker = run[0] as "`" | "~";
    const contentStart = base + terminatorEnd;
    const content = text.slice(contentStart);
    if (containsClosingFence(content, marker, run.length)) return null;
    const syntheticPrefix = `${indent}${run}\n`;
    const stableLength = committableLinePrefixLength(content);
    const stableValue =
      stableLength === 0
        ? ""
        : this.fenceValue({ syntheticPrefix }, content.slice(0, stableLength));
    if (stableValue === undefined) return null;
    const pendingStart = contentStart + stableLength;
    const stableSource = content.slice(0, stableLength);
    const valuePrefix =
      stableLength === 0 ? "" : `${stableValue}${trailingLineTerminator(stableSource)}`;
    const pendingValue = this.fenceValue({ syntheticPrefix }, text.slice(pendingStart));
    if (pendingValue === undefined || `${valuePrefix}${pendingValue}` !== node.value) return null;
    return {
      marker,
      markerLength: run.length,
      syntheticPrefix,
      codeIndex,
      frozen,
      tail,
      pendingStart,
      valuePrefix,
      end: { line: end.line, column: end.column, offset: end.offset },
      endedWithCarriageReturn: text.endsWith("\r"),
    };
  }

  private updateOpenFence(
    state: OpenFenceState,
    text: string,
    previousText: string,
  ): IncrementalBlocks | undefined {
    const pending = text.slice(state.pendingStart);
    if (containsClosingFence(pending, state.marker, state.markerLength)) return undefined;
    const pendingValue = this.fenceValue(state, pending);
    if (pendingValue === undefined) return undefined;
    const stableLength = committableLinePrefixLength(pending);
    const stableValue =
      stableLength === 0 ? "" : this.fenceValue(state, pending.slice(0, stableLength));
    if (stableValue === undefined) return undefined;
    const block = state.tail[state.codeIndex] as PositionedBlock;
    const previousNode = block.node as Code & { position: NonNullable<Code["position"]> };
    const end = advancePoint(
      state.end,
      text.slice(previousText.length),
      state.endedWithCarriageReturn,
    );
    const node: Code = {
      ...previousNode,
      value: `${state.valuePrefix}${pendingValue}`,
      position: { start: previousNode.position.start, end },
    };
    const tail = state.tail.map((entry, index) =>
      index === state.codeIndex ? { ...entry, node } : entry,
    );
    const cached = {
      frozen: state.frozen,
      tail,
      generation: this.generation,
    };
    this.openFence = {
      ...state,
      tail,
      pendingStart: state.pendingStart + stableLength,
      valuePrefix:
        stableLength === 0
          ? state.valuePrefix
          : `${state.valuePrefix}${stableValue}${trailingLineTerminator(pending.slice(0, stableLength))}`,
      end,
      endedWithCarriageReturn: text.endsWith("\r"),
    };
    return cached;
  }

  update(text: string): IncrementalBlocks {
    if (this.cached !== null && text === this.prevText) return this.cached;
    if (!text.startsWith(this.prevText)) {
      this.prevText = "";
      this.tailStart = 0;
      this.frozen = [];
      this.openFence = null;
      this.generation += 1;
    }
    const previousText = this.prevText;
    if (previousText !== "" && this.openFence !== null) {
      const incremental = this.updateOpenFence(this.openFence, text, previousText);
      if (incremental !== undefined) {
        this.prevText = text;
        this.cached = incremental;
        return incremental;
      }
      this.openFence = null;
    }
    this.prevText = text;
    const base = this.tailStart;
    const blocks = this.parse(text.slice(base)).children;
    let firstUnstable = Math.max(0, blocks.length - UNSTABLE_TAIL_BLOCKS);
    if (firstUnstable > 0) {
      const cutEnd = blocks[firstUnstable - 1]?.position?.end.offset;
      if (cutEnd === undefined) {
        firstUnstable = 0;
      } else {
        for (const node of blocks.slice(0, firstUnstable)) {
          this.frozen.push({ node, key: blockKey(node, base, this.frozen.length) });
        }
        this.tailStart = base + cutEnd;
      }
    }
    const tail = blocks.slice(firstUnstable).map((node, index) => ({
      node,
      key: blockKey(node, base, index),
    }));
    this.cached = { frozen: [...this.frozen], tail, generation: this.generation };
    this.openFence = this.openFenceState(text, base, tail, this.cached.frozen);
    return this.cached;
  }
}
