/**
 * Direct mdast-to-React renderer: one switch over parsed nodes so streaming
 * can cache frozen blocks as React elements. The rendered DOM follows the
 * ported pipeline and must not drift. External link and image destinations
 * pass a protocol allowlist; raw HTML renders as literal text (no HTML enters
 * the DOM) and KaTeX runs without trusted commands. Unmapped node types render
 * nothing rather than throwing, because grammars registered elsewhere may
 * extend the union.
 */

import { Fragment, createElement, useState } from "react";
import type { Key, ReactNode } from "react";
import clsx from "clsx";
import type * as Md from "mdast";
import type {} from "mdast-util-math";
import { normalizeUri } from "micromark-util-sanitize-uri";
import { classifyLinkPath, LinkIconMedium, type LinkIconKind } from "./link-glyph.tsx";
import type { CodeToolbarLabels } from "./code-toolbar.tsx";
import { CodeBlock } from "./code-block.tsx";
import { Tex } from "./tex.tsx";
import type { PositionedBlock } from "./incremental.ts";
import css from "./MarkdownText.module.css";

/** Copy-button labels forwarded to fence code blocks; copy arrives via props, the package owns no locale. */
export interface MarkdownCodeLabels {
  /** Copy-button idle label. */
  copyLabel: string;
  /** Copy-button label during the post-copy confirmation window. */
  copiedLabel: string;
  /** Shared card controls; omitted for custom toolbar layouts. */
  toolbarLabels?: CodeToolbarLabels | undefined;
}

export interface MarkdownLabels {
  code: MarkdownCodeLabels;
  footnotes: string;
}

/**
 * One inline-code token the owning surface resolved to a real file. `label` is
 * the caller's copy — the package owns no language fallback — and `title` is the
 * full path, the same disambiguator the row's chips carry.
 */
export interface MarkdownFileMention {
  /** Opens the file's preview. */
  open: () => void;
  /** Accessible name for the resolved control. */
  label: string;
  /** Full path, carried as the control's `title`. */
  title: string;
}

/** The owning surface's mention resolver; a token it does not resolve stays inert code. */
export interface MarkdownFileMentions {
  resolve: (value: string) => MarkdownFileMention | undefined;
}

/**
 * The owning surface's plain-text decorator: a value it resolves replaces the literal
 * text node with the owner's nodes (a chat message's confirmed slash token, today). A
 * value it does not resolve keeps the text literal, and the decorator never runs inside
 * an anchor, where the owner's control would nest. With `breaks` on it receives one line
 * at a time, so its tokens still resolve across a soft newline.
 */
export type MarkdownTextDecorator = (value: string) => ReactNode | undefined;

function sanitizeUrl(url: string): string {
  try {
    switch (new URL(url).protocol) {
      case "http:":
      case "https:":
      case "mailto:":
        return url;
      default:
        return "";
    }
  } catch {
    return "";
  }
}

function remoteImageUrl(url: string): string | undefined {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/** Link/image reference targets collected from a document (first definition per identifier wins, as in CommonMark). */
export interface ReferenceTargets {
  definitions: Map<string, Md.Definition>;
  footnotes: Map<string, Md.FootnoteDefinition>;
}

export function createReferenceTargets(): ReferenceTargets {
  return { definitions: new Map(), footnotes: new Map() };
}

/**
 * Record every definition and footnote definition under `nodes` into
 * `targets`, depth-first, keeping the first definition per identifier.
 */
export function collectReferenceTargets(
  nodes: readonly Md.RootContent[],
  targets: ReferenceTargets,
): void {
  for (const node of nodes) {
    if (node.type === "definition") {
      const id = node.identifier.toUpperCase();
      if (!targets.definitions.has(id)) targets.definitions.set(id, node);
    } else if (node.type === "footnoteDefinition") {
      const id = node.identifier.toUpperCase();
      if (!targets.footnotes.has(id)) targets.footnotes.set(id, node);
    }
    if ("children" in node) collectReferenceTargets(node.children, targets);
  }
}

/** One render pass's state: immutable options and targets plus the footnote numbering accumulated in document order. */
export interface MarkdownRenderContext {
  /** Streaming arm: fences highlight incrementally as they grow; TeX stays literal until the settled pass. */
  readonly streaming: boolean;
  readonly labels: MarkdownLabels;
  /** Inside a blockquote's children: tables there always fill the quote's width. */
  readonly inBlockquote?: boolean;
  /** Compact variant: fence cards take the tight margins of the compact ladder. */
  readonly compact?: boolean;
  /** Inside an anchor's children: interactive mentions must not nest there. */
  readonly inLink?: boolean;
  /** The owning surface's file mentions; absent, every inline-code token stays inert. */
  readonly mentions?: MarkdownFileMentions | undefined;
  /** The owning surface's plain-text decorator; absent, every text node renders literally. */
  readonly decorateText?: MarkdownTextDecorator | undefined;
  /** Draw each soft line break as `<br/>`: a sender's typed newlines survive prose. */
  readonly breaks?: boolean;
  /** Reference targets visible to this pass. */
  readonly targets: ReferenceTargets;
  /** Footnote identifiers in first-reference order; a footnote's number is its 1-based index here. */
  readonly footnoteOrder: string[];
  /** References rendered per identifier; drives the section's back-reference count. */
  readonly footnoteCounts: Map<string, number>;
}

/**
 * Render top-level blocks. Nodes that render nothing (definitions, unmapped
 * types) are dropped rather than kept as null placeholders, matching the
 * replaced pipeline's child lists so separator newlines land identically.
 */
export function renderBlocks(
  blocks: readonly PositionedBlock[],
  context: MarkdownRenderContext,
): ReactNode[] {
  return blocks
    .map((block) => renderNode(block.node, block.key, context))
    .filter((element) => element !== null);
}

/**
 * Interleave the newline text nodes the replaced pipeline emitted between
 * block-level children. They are invisible between elements but coalesce
 * into adjacent literal raw-HTML text, where the DOM parity fixtures pin
 * them.
 */
export function wrapBlockChildren(elements: readonly ReactNode[], edges: boolean): ReactNode[] {
  const wrapped: ReactNode[] = [];
  for (const element of elements) {
    if (edges || wrapped.length > 0) wrapped.push("\n");
    wrapped.push(element);
  }
  if (edges && elements.length > 0) wrapped.push("\n");
  return wrapped;
}

/**
 * A block child rendered for a parent that must tell paragraphs apart from
 * other blocks (list items unwrap them when tight; footnote bodies receive
 * their back-references inside the trailing paragraph).
 */
type BlockEntry = { paragraph: ReactNode[] } | { element: ReactNode };

function renderBlockEntries(
  blocks: readonly Md.RootContent[],
  context: MarkdownRenderContext,
): BlockEntry[] {
  const entries: BlockEntry[] = [];
  for (const [index, block] of blocks.entries()) {
    if (block.type === "paragraph") {
      entries.push({ paragraph: renderChildren(block.children, context) });
    } else {
      const element = renderNode(block, index, context);
      if (element !== null) entries.push({ element });
    }
  }
  return entries;
}

function renderChildren(
  nodes: readonly Md.RootContent[],
  context: MarkdownRenderContext,
): ReactNode[] {
  return nodes.map((node, index) => renderNode(node, index, context));
}

/**
 * One raw string with its soft line breaks as literal `<br/>`s: document Markdown folds
 * a single newline into a space, while a chat message keeps the lines its sender typed.
 * `decorate` runs per line when the owner decorates prose, so a decorated line still
 * breaks and a token at the end of a line is still a token; a literal HTML block passes
 * no decorator, because its text is shown verbatim.
 */
function renderTextLines(
  value: string,
  decorate: ((line: string) => ReactNode | undefined) | undefined,
): ReactNode[] {
  const parts: ReactNode[] = [];
  for (const [index, line] of value.split("\n").entries()) {
    if (index > 0) parts.push(<br key={index} />);
    if (line.length === 0) continue;
    const decorated = decorate?.(line);
    if (decorated === undefined) parts.push(line);
    else parts.push(<Fragment key={`line-${index}`}>{decorated}</Fragment>);
  }
  return parts;
}

function renderNode(node: Md.RootContent, key: Key, context: MarkdownRenderContext): ReactNode {
  switch (node.type) {
    case "text": {
      if (context.breaks === true && node.value.includes("\n")) {
        const decorate = context.inLink === true ? undefined : context.decorateText;
        return <Fragment key={key}>{renderTextLines(node.value, decorate)}</Fragment>;
      }
      // An anchor's children must not gain an interactive control of their own, so the
      // owner's decorator stands down there exactly as the mention resolver does.
      const decorated = context.inLink === true ? undefined : context.decorateText?.(node.value);
      if (decorated !== undefined) return <Fragment key={key}>{decorated}</Fragment>;
      return node.value;
    }
    case "paragraph":
      return <p key={key}>{renderChildren(node.children, context)}</p>;
    case "heading":
      return createElement(`h${node.depth}`, { key }, ...renderChildren(node.children, context));
    case "blockquote":
      return (
        <blockquote key={key}>
          {wrapBlockChildren(
            renderChildren(node.children, { ...context, inBlockquote: true }).filter(
              (child) => child !== null,
            ),
            true,
          )}
        </blockquote>
      );
    case "thematicBreak":
      return <hr key={key} />;
    case "break":
      return (
        <Fragment key={key}>
          <br />
          {"\n"}
        </Fragment>
      );
    case "strong":
      return <strong key={key}>{renderChildren(node.children, context)}</strong>;
    case "emphasis":
      return <em key={key}>{renderChildren(node.children, context)}</em>;
    case "delete":
      return <del key={key}>{renderChildren(node.children, context)}</del>;
    case "inlineCode": {
      const value = node.value.replace(/\r?\n|\r/g, " ");
      const href = inlineCodeHttpUrl(value);
      if (href !== undefined)
        return <code key={key}>{renderSafeLink(href, [value], key, false)}</code>;
      // A resolved token keeps the chip and gains the control; an unresolved or
      // ambiguous one, or one inside an anchor, stays the inert code it is today.
      const mention = context.inLink === true ? undefined : context.mentions?.resolve(value);
      if (mention === undefined) return <code key={key}>{value}</code>;
      return (
        <button
          key={key}
          type="button"
          className={css.mention}
          title={mention.title}
          aria-label={mention.label}
          onClick={mention.open}
        >
          <code>{value}</code>
        </button>
      );
    }
    case "html":
      // Raw HTML is literal text, never an element. With `breaks` on, its block's own
      // newlines are the only breaks the reader has: a block runs to the next blank line,
      // so the sender's lines would otherwise fold into spaces between the tags.
      if (context.breaks === true && node.value.includes("\n")) {
        return <Fragment key={key}>{renderTextLines(node.value, undefined)}</Fragment>;
      }
      return node.value;
    case "code":
      return renderCode(node, key, context);
    case "math":
      return <Tex key={key} value={node.value} display />;
    case "inlineMath":
      return <Tex key={key} value={node.value} display={false} />;
    case "list":
      return renderList(node, key, context);
    case "listItem":
      return renderListItem(node, listItemLoose(node), key, context);
    case "table":
      return renderTable(node, key, context);
    case "link":
      return renderAnchor(
        node.url,
        renderChildren(node.children, { ...context, inLink: true }),
        key,
        linkGlyphFor(node.url, node.children),
      );
    case "linkReference":
      return renderLinkReference(node, key, context);
    case "image":
      return renderImage(node.url, node.alt ?? "", key);
    case "imageReference":
      return renderImageReference(node, key, context);
    case "footnoteReference":
      return renderFootnoteReference(node, key, context);
    case "definition":
    case "footnoteDefinition":
      return null;
    default:
      return null;
  }
}

function renderCode(node: Md.Code, key: Key, context: MarkdownRenderContext): ReactNode {
  const language = node.lang ?? undefined;
  if (node.value === "") {
    return (
      <pre key={key}>
        <code className={language === undefined ? undefined : `language-${language}`} />
      </pre>
    );
  }
  const lang = language === undefined ? undefined : /^[\w-]+/.exec(language)?.[0];
  if (!context.streaming && lang === "math") {
    return <Tex key={key} value={`${node.value}\n`} display />;
  }
  return (
    <CodeBlock
      key={key}
      code={`${node.value}\n`}
      lang={lang}
      streaming={context.streaming}
      className={context.compact === true ? css.codeBlockCompact : undefined}
      copyLabel={context.labels.code.copyLabel}
      copiedLabel={context.labels.code.copiedLabel}
      toolbarLabels={context.labels.code.toolbarLabels}
    />
  );
}

/** A list is loose when it or any of its items is spread; every item then keeps its paragraphs. */
function listLoose(list: Md.List): boolean {
  return (list.spread ?? false) || list.children.some(listItemLoose);
}

function listItemLoose(item: Md.ListItem): boolean {
  return item.spread ?? item.children.length > 1;
}

function renderList(node: Md.List, key: Key, context: MarkdownRenderContext): ReactNode {
  const loose = listLoose(node);
  const properties: { start?: number; className?: string } = {};
  if (typeof node.start === "number" && node.start !== 1) properties.start = node.start;
  if (node.children.some((item) => typeof item.checked === "boolean")) {
    properties.className = "contains-task-list";
  }
  return createElement(
    node.ordered === true ? "ol" : "ul",
    { key, ...properties },
    ...node.children.map((item, index) => renderListItem(item, loose, index, context)),
  );
}

function renderListItem(
  item: Md.ListItem,
  loose: boolean,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const entries = renderBlockEntries(item.children, context);
  const task = typeof item.checked === "boolean";
  if (task) {
    const checkbox = (
      <input key="task-checkbox" type="checkbox" checked={item.checked === true} disabled />
    );
    const head = entries[0];
    if (head !== undefined && "paragraph" in head) {
      head.paragraph = head.paragraph.length > 0 ? [checkbox, " ", ...head.paragraph] : [checkbox];
    } else {
      entries.unshift({ paragraph: [checkbox] });
    }
  }
  const parts: ReactNode[] = [];
  for (const [index, entry] of entries.entries()) {
    const isParagraph = "paragraph" in entry;
    if (loose || index !== 0 || !isParagraph) parts.push("\n");
    if (!isParagraph) parts.push(entry.element);
    else if (loose) parts.push(<p key={`p-${index}`}>{entry.paragraph}</p>);
    else parts.push(<Fragment key={`p-${index}`}>{entry.paragraph}</Fragment>);
  }
  const tail = entries[entries.length - 1];
  if (tail !== undefined && (loose || !("paragraph" in tail))) parts.push("\n");
  return (
    <li key={key} className={task ? "task-list-item" : undefined}>
      {parts}
    </li>
  );
}

function renderTable(node: Md.Table, key: Key, context: MarkdownRenderContext): ReactNode {
  const align = node.align ?? null;
  const [headRow, ...bodyRows] = node.children;
  const columns = align === null ? (headRow?.children.length ?? 0) : align.length;
  const wide = columns >= 4 && context.inBlockquote !== true;
  return (
    <div
      key={key}
      className={clsx(
        css.tableScroll,
        wide && css.tableWide,
        wide && "md-table-wide",
        !wide && css.tableFill,
      )}
      tabIndex={wide ? 0 : undefined}
    >
      <table>
        {headRow !== undefined && <thead>{renderTableRow(headRow, "th", align, 0, context)}</thead>}
        {bodyRows.length > 0 && (
          <tbody>
            {bodyRows.map((row, index) => renderTableRow(row, "td", align, index + 1, context))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function renderTableRow(
  row: Md.TableRow,
  cellTag: "th" | "td",
  align: readonly Md.AlignType[] | null,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const length = align === null ? row.children.length : align.length;
  const cells: ReactNode[] = [];
  for (let index = 0; index < length; index++) {
    const cell = row.children[index];
    const alignValue = align?.[index];
    cells.push(
      createElement(
        cellTag,
        { key: index, style: alignValue == null ? undefined : { textAlign: alignValue } },
        ...(cell === undefined ? [] : renderChildren(cell.children, context)),
      ),
    );
  }
  return <tr key={key}>{cells}</tr>;
}

/** An anchor that wraps only images already carries its preview: it keeps one target and no glyph. */
function anchorWrapsOnlyImages(children: readonly Md.PhrasingContent[]): boolean {
  return (
    children.length > 0 &&
    children.every((child) => child.type === "image" || child.type === "imageReference")
  );
}

/**
 * The link's visible text when every child is literal text. A link that spells its own
 * destination needs no decorative category glyph: the text already says where it goes,
 * and the 16px glyph can orphan itself at the start of a wrapped URL line.
 */
function literalLinkText(children: readonly Md.PhrasingContent[]): string | undefined {
  let text = "";
  for (const child of children) {
    if (child.type !== "text") return undefined;
    text += child.value;
  }
  return text;
}

/** Whether one markdown link draws the leading category glyph. */
function linkGlyphFor(url: string, children: readonly Md.PhrasingContent[]): boolean {
  return !anchorWrapsOnlyImages(children) && literalLinkText(children) !== url;
}

/**
 * The leading glyph's category: the link path's own artifact category, or the URL glyph —
 * a known host's site mark, else the globe — where the path names no artifact at all, which
 * is every bare origin and mail address and is what upstream draws for a link.
 */
function linkGlyphKind(pathname: string): LinkIconKind {
  // A bare origin has no artifact path: `/` must not classify as the folder glyph.
  if (pathname === "" || pathname === "/") return "url";
  const kind = classifyLinkPath(pathname);
  return kind === "other" ? "url" : kind;
}

/** Anchor over an already-authored href: allowlisted or unwrapped, with its leading category glyph. */
function renderSafeLink(href: string, children: ReactNode[], key: Key, glyph = true): ReactNode {
  const safeHref = sanitizeUrl(href);
  if (safeHref === "") return <Fragment key={key}>{children}</Fragment>;
  const url = new URL(safeHref);
  const external = url.protocol === "http:" || url.protocol === "https:";
  return (
    <a
      key={key}
      href={safeHref}
      className={glyph ? css.linkWithGlyph : undefined}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {glyph ? (
        <LinkIconMedium
          kind={external ? linkGlyphKind(url.pathname) : "url"}
          href={safeHref}
          className={css.linkIcon}
        />
      ) : null}
      {glyph ? <span className={css.linkLabel}>{children}</span> : children}
    </a>
  );
}

/** Local destinations are not displayable here: the allowlist unwraps them to their children. */
function renderAnchor(url: string, children: ReactNode[], key: Key, glyph = true): ReactNode {
  return renderSafeLink(normalizeUri(url), children, key, glyph);
}

/**
 * The complete inline-code value when it is exactly an absolute HTTP(S) URL
 * (no surrounding whitespace); anything else stays inert code.
 */
function inlineCodeHttpUrl(value: string): string | undefined {
  if (value.trim() !== value) return undefined;
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}

function renderImage(url: string, alt: string, key: Key): ReactNode {
  const src = remoteImageUrl(sanitizeUrl(normalizeUri(url)));
  if (src === undefined)
    return (
      <span key={key} className={css.imageAlt}>
        {alt}
      </span>
    );
  return (
    <LoadedMarkdownImage key={`${String(key)}:${src}`} src={src} alt={alt} destination={url} />
  );
}

function LoadedMarkdownImage({
  src,
  alt,
  destination,
}: {
  src: string;
  alt: string;
  destination: string;
}): ReactNode {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className={css.imageAlt}>{alt || destination}</span>;
  return (
    <img
      className={css.image}
      src={src}
      alt={alt}
      onError={() => {
        setFailed(true);
      }}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
    />
  );
}

/** The bracketed source text a reference reverts to when its definition is missing. */
function referenceSuffix(node: Md.LinkReference | Md.ImageReference): string {
  if (node.referenceType === "collapsed") return "][]";
  if (node.referenceType === "full") return `][${node.label ?? node.identifier}]`;
  return "]";
}

function renderLinkReference(
  node: Md.LinkReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const definition = context.targets.definitions.get(node.identifier.toUpperCase());
  if (definition === undefined) {
    return (
      <Fragment key={key}>
        {"["}
        {renderChildren(node.children, context)}
        {referenceSuffix(node)}
      </Fragment>
    );
  }
  return renderAnchor(
    definition.url,
    renderChildren(node.children, { ...context, inLink: true }),
    key,
    linkGlyphFor(definition.url, node.children),
  );
}

function renderImageReference(
  node: Md.ImageReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const definition = context.targets.definitions.get(node.identifier.toUpperCase());
  if (definition === undefined) return `![${node.alt ?? ""}${referenceSuffix(node)}`;
  return renderImage(definition.url, node.alt ?? "", key);
}

function renderFootnoteReference(
  node: Md.FootnoteReference,
  key: Key,
  context: MarkdownRenderContext,
): ReactNode {
  const id = node.identifier.toUpperCase();
  const seen = context.footnoteCounts.get(id);
  if (seen === undefined) context.footnoteOrder.push(id);
  context.footnoteCounts.set(id, (seen ?? 0) + 1);
  return <sup key={key}>{String(context.footnoteOrder.indexOf(id) + 1)}</sup>;
}

/**
 * Render the trailing footnote section for every footnote referenced during
 * the pass, in first-reference order, with one plain-text back-reference
 * marker per rendered reference.
 */
export function renderFootnoteSection(context: MarkdownRenderContext): ReactNode | null {
  const items: ReactNode[] = [];
  for (const id of context.footnoteOrder) {
    const definition = context.targets.footnotes.get(id);
    if (definition === undefined) continue;
    const count = context.footnoteCounts.get(id) ?? 0;
    const backrefs: ReactNode[] = [];
    for (let reference = 1; reference <= count; reference++) {
      if (backrefs.length > 0) backrefs.push(" ");
      backrefs.push("↩");
      if (reference > 1) backrefs.push(<sup key={`re-${reference}`}>{String(reference)}</sup>);
    }
    const entries = renderBlockEntries(definition.children, context);
    const tail = entries[entries.length - 1];
    const body: ReactNode[] = entries.map((entry, index) =>
      "paragraph" in entry ? (
        <p key={`p-${index}`}>
          {entry.paragraph}
          {entry === tail && <> {backrefs}</>}
        </p>
      ) : (
        entry.element
      ),
    );
    if (tail === undefined || !("paragraph" in tail)) body.push(...backrefs);
    items.push(
      <li key={id} id={`user-content-fn-${normalizeUri(id.toLowerCase())}`}>
        {wrapBlockChildren(body, true)}
      </li>,
    );
  }
  if (items.length === 0) return null;
  return (
    <section key="footnotes" data-footnotes className="footnotes">
      <h2 id="footnote-label" className="sr-only">
        {context.labels.footnotes}
      </h2>
      <ol>{items}</ol>
    </section>
  );
}
