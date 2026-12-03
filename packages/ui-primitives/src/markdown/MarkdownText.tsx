/**
 * Untrusted assistant-Markdown renderer over the direct mdast pipeline
 * (`parse.ts` grammars, the incremental streaming parser, `render.tsx`). While
 * a message streams, all but the trailing two blocks freeze as cached React
 * elements keyed by absolute source offset, so only the source tail re-parses
 * per chunk and React reconciles across the freeze boundary instead of
 * remounting.
 */

import { memo, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import clsx from "clsx";
import { IncrementalMarkdownParser } from "./incremental.ts";
import { parseGfm, parseGfmWithMath } from "./parse.ts";
import {
  collectReferenceTargets,
  createReferenceTargets,
  renderBlocks,
  renderFootnoteSection,
  wrapBlockChildren,
} from "./render.tsx";
import type {
  MarkdownFileMentions,
  MarkdownLabels,
  MarkdownRenderContext,
  MarkdownTextDecorator,
  ReferenceTargets,
} from "./render.tsx";
import css from "./MarkdownText.module.css";

export type {
  MarkdownCodeLabels,
  MarkdownFileMention,
  MarkdownFileMentions,
  MarkdownLabels,
  MarkdownTextDecorator,
} from "./render.tsx";

/** One arm's immutable render options; a new identity of any field replaces the streaming cache. */
type RenderOptions = {
  labels: MarkdownLabels;
  compact: boolean;
  mentions: MarkdownFileMentions | undefined;
  decorateText: MarkdownTextDecorator | undefined;
  breaks: boolean;
};

function sameRenderOptions(left: RenderOptions, right: RenderOptions): boolean {
  return (
    left.labels === right.labels &&
    left.compact === right.compact &&
    left.mentions === right.mentions &&
    left.decorateText === right.decorateText &&
    left.breaks === right.breaks
  );
}

/** One settled full render: parse with math, resolve references, append the footnote section. */
function renderSettled(text: string, options: RenderOptions): ReactNode[] {
  const root = parseGfmWithMath(text);
  const targets = createReferenceTargets();
  collectReferenceTargets(root.children, targets);
  const context: MarkdownRenderContext = {
    streaming: false,
    labels: options.labels,
    compact: options.compact,
    mentions: options.mentions,
    decorateText: options.decorateText,
    breaks: options.breaks,
    targets,
    footnoteOrder: [],
    footnoteCounts: new Map(),
  };
  const blocks = wrapBlockChildren(
    renderBlocks(
      root.children.map((node, index) => ({
        node,
        /* v8 ignore next -- parseGfm stamps every top-level node. */
        key: node.position?.start.offset ?? -(index + 1),
      })),
      context,
    ),
    false,
  );
  const section = renderFootnoteSection(context);
  return section === null ? blocks : [...blocks, "\n", section];
}

/**
 * Streaming render state for one growing message: the incremental parser,
 * the frozen blocks' cached elements, and the reference/footnote state their
 * rendering consumed (footnote numbering assigned to frozen references is
 * final, so the tail continues from a copy of it each frame).
 */
class StreamingRenderer {
  private readonly parser = new IncrementalMarkdownParser(parseGfm);
  private generation = -1;
  private frozenCount = 0;
  private frozenElements: ReactNode[] = [];
  private frozenTargets: ReferenceTargets = createReferenceTargets();
  private frozenFootnoteOrder: string[] = [];
  private frozenFootnoteCounts = new Map<string, number>();
  private lastText: string | null = null;
  private lastRendered: ReactNode[] = [];

  /**
   * @param options - Labels, the mentions resolver and the text decorator are baked into
   * cached elements, so the owner replaces the renderer whenever an identity changes.
   */
  constructor(private readonly options: RenderOptions) {}

  /**
   * Render the current accumulated text. Idempotent per text value, so React
   * may re-execute the calling render freely.
   */
  render(text: string): ReactNode[] {
    if (text === this.lastText) return this.lastRendered;
    const { frozen, tail, generation } = this.parser.update(text);
    if (generation !== this.generation) {
      this.generation = generation;
      this.frozenCount = 0;
      this.frozenElements = [];
      this.frozenTargets = createReferenceTargets();
      this.frozenFootnoteOrder = [];
      this.frozenFootnoteCounts = new Map();
    }
    const newlyFrozen = frozen.slice(this.frozenCount);
    collectReferenceTargets(
      newlyFrozen.map((block) => block.node),
      this.frozenTargets,
    );
    const frameTargets: ReferenceTargets = {
      definitions: new Map(this.frozenTargets.definitions),
      footnotes: new Map(this.frozenTargets.footnotes),
    };
    collectReferenceTargets(
      tail.map((block) => block.node),
      frameTargets,
    );
    if (newlyFrozen.length > 0) {
      const frozenContext: MarkdownRenderContext = {
        streaming: true,
        ...this.options,
        targets: frameTargets,
        footnoteOrder: this.frozenFootnoteOrder,
        footnoteCounts: this.frozenFootnoteCounts,
      };
      const batch = [...this.frozenElements];
      for (const element of renderBlocks(newlyFrozen, frozenContext)) {
        if (batch.length > 0) batch.push("\n");
        batch.push(element);
      }
      this.frozenElements = batch;
      this.frozenCount = frozen.length;
    }
    const tailContext: MarkdownRenderContext = {
      streaming: true,
      ...this.options,
      targets: frameTargets,
      footnoteOrder: [...this.frozenFootnoteOrder],
      footnoteCounts: new Map(this.frozenFootnoteCounts),
    };
    const children = [...this.frozenElements];
    for (const element of renderBlocks(tail, tailContext)) {
      if (children.length > 0) children.push("\n");
      children.push(element);
    }
    const section = renderFootnoteSection(tailContext);
    if (section !== null) children.push("\n", section);
    this.lastText = text;
    this.lastRendered = children;
    return this.lastRendered;
  }
}

/**
 * Render untrusted assistant-authored Markdown as semantic React elements.
 * `streaming` parses incrementally and highlights fences as they grow; `labels`,
 * `mentions` and `decorateText` must be reference-stable, because a new identity
 * discards the streaming render cache mid-message. `variant="compact"` uses
 * secondary text sizing, uniform bold headings and tight block spacing. `breaks`
 * keeps a sender's single newlines as line breaks instead of folding them into
 * spaces, and `decorateText` lets the owning surface replace a plain-text token
 * with its own control.
 */
export const MarkdownText = memo(function MarkdownText({
  text,
  streaming = false,
  labels,
  mentions,
  variant = "body",
  breaks = false,
  decorateText,
}: {
  text: string;
  streaming?: boolean;
  labels: MarkdownLabels;
  /** File mentions for inline-code tokens; keep it reference-stable, like `labels`. */
  mentions?: MarkdownFileMentions | undefined;
  variant?: "body" | "compact";
  /** Draw soft line breaks as `<br/>`; a chat message keeps the lines it was typed with. */
  breaks?: boolean;
  /** Plain-text decorator for owner controls; keep it reference-stable, like `labels`. */
  decorateText?: MarkdownTextDecorator | undefined;
}) {
  const streamRef = useRef<StreamingRenderer | null>(null);
  const streamOptionsRef = useRef<RenderOptions | null>(null);
  const children = useMemo(() => {
    const options: RenderOptions = {
      labels,
      compact: variant === "compact",
      mentions,
      decorateText,
      breaks,
    };
    if (!streaming) {
      streamRef.current = null;
      return renderSettled(text, options);
    }
    const previous = streamOptionsRef.current;
    if (streamRef.current === null || previous === null || !sameRenderOptions(previous, options)) {
      streamRef.current = new StreamingRenderer(options);
      streamOptionsRef.current = options;
    }
    return streamRef.current.render(text);
  }, [text, streaming, labels, mentions, variant, breaks, decorateText]);
  return (
    <div
      className={clsx(css.markdown, variant === "compact" && css.compact)}
      data-markdown-variant={variant === "compact" ? variant : undefined}
    >
      {children}
    </div>
  );
});
