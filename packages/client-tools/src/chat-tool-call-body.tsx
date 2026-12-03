import { useCallback, useEffect, useState } from "react";
import {
  CodeToolbar,
  DiffBlock,
  PathLabel,
  TerminalBlock,
  cn,
  writeClipboard,
  type CodeToolbarLabels,
  type TerminalBlockProps,
} from "@durable-agents/ui-primitives";
import { ChatLspCard } from "./chat-lsp-card.js";
import { ChatTerminalCard } from "./chat-terminal-card.js";
import type { FileToolView } from "./file-tool-view.js";
import { ChatToolDetailsCard } from "./chat-tool-details-card.js";
import type { LspRowModel } from "./lsp-row.js";
import { asRecord } from "./record.js";
import { isTerminalCardView, type TerminalToolView } from "./terminal-tool-view.js";
import type { DetailCardModel } from "./tool-row-details.js";
import { structuredValueCard } from "./tool-record-view.js";
import {
  diffToHunks,
  imageCardMeta,
  readCardModel,
  searchCardMeta,
  searchRecovery,
} from "./tool-row-kinds.js";
import {
  escapeHtml,
  foldCodeBlockHtml,
  languageForPath,
  languageForText,
  renderCodeBlockHtml,
  renderCodeInnerHtml,
} from "./code-highlight.js";
import styles from "./chat-tool-call-body.module.css";

/**
 * The row's expanded body, ported from
 * `apps/web/src/features/ai/ui/chat-tool-call-body.tsx:1-325`.
 *
 * The In/Out vocabulary, the one card per kind, the fold, and the highlighter's first-paint
 * contract are the reference's. Two adaptations, both named in spec 04:
 *
 * - the highlighter is this repo's own (`./code-highlight.ts`), so `pre.th-code` becomes a
 *   `[data-da-code]` block with `[data-line]` rows;
 * - `TerminalBlock` comes from `@durable-agents/ui-primitives`.
 */

const FOLD_HEAD = 10;
const FOLD_TAIL = 10;

/** The code row's toolbar copy: the same labels the transcript's Markdown fences use. */
const CODE_TOOLBAR_LABELS: CodeToolbarLabels = {
  codeLabel: "Code",
  wrapLabel: "Wrap lines",
  unwrapLabel: "No wrap",
};

type ToolCallBodyProps = {
  readonly isFailed: boolean;
  readonly details?: DetailCardModel | null | undefined;
  readonly inText?: string | undefined;
  readonly inCode?: { readonly code: string; readonly lang?: string | undefined } | undefined;
  readonly outText?: string | undefined;
  readonly outView?: FileToolView | null | undefined;
  /** Recorded file-tool arguments, used only by a decoded read/search card's header. */
  readonly fileInput?: unknown;
  /** Recorded tool name distinguishes missing file results from unrelated generic calls. */
  readonly fileToolName?: string | undefined;
  /**
   * The out view is the whole body. A file change's committed or pending diff already
   * names the file and every changed line, so the same change is not restated as `In` JSON
   * under an `Out` title. A call with no diff (a failure, an undecodable result) keeps the
   * generic In/Out vocabulary.
   */
  readonly diffOnly?: boolean | undefined;
  readonly stdout?: string | undefined;
  readonly stderr?: string | undefined;
  readonly truncated?: boolean | undefined;
  readonly distinctError?: string | null | undefined;
  readonly emptyText?: string | undefined;
  readonly fallback?: string | undefined;
  /**
   * The shell row's ONE terminal card. When present it replaces the In/Out sections
   * entirely — the card carries the command, the run state and the output — so no other
   * row kind grows a second terminal branch.
   */
  readonly terminal?: TerminalBlockProps | undefined;
  /**
   * The committed `lsp` call's decoded card (`lspRowModel`), or absent/`null` when its
   * halves do not decode. Upstream presents the same call as a search card
   * (`packages/lsp/tool-lsp/src/render.ts:184-190`), so the decoded card is the body's
   * whole vocabulary here; without one, the In/Out text stands unchanged.
   */
  readonly lsp?: LspRowModel | null | undefined;
  /**
   * One decoded `terminal_*` call's card model (`terminalToolView`), or absent/`null` when
   * its recorded halves do not decode. A card view replaces the In/Out sections entirely, the
   * way the `lsp` card does; the failure view carries no facts, so it keeps the In/Out path
   * and the row's own failure sentence.
   */
  readonly terminalView?: TerminalToolView | null | undefined;
};

function terminalCapText(hiddenLines: number): string {
  return hiddenLines > 0
    ? `Output truncated · ${hiddenLines} earlier lines hidden`
    : "Output truncated";
}

/**
 * The reference's first-paint contract, as a hook: the escaped source is what renders until
 * the engine resolves, and the highlighted markup is injected when it does. The previous
 * result is dropped at render time rather than in an effect — a synchronous reset inside an
 * effect is a cascading render the linter (rightly) refuses.
 */
function useHighlighted(code: string, lang: string | undefined): { html: string | null } {
  const [state, setState] = useState<{
    code: string;
    lang: string | undefined;
    html: string;
  } | null>(null);
  if (state !== null && (state.code !== code || state.lang !== lang)) setState(null);
  const stale = state !== null && (state.code !== code || state.lang !== lang);
  useEffect(() => {
    let cancelled = false;
    void renderCodeInnerHtml(code, lang).then((next) => {
      if (!cancelled) setState({ code, lang, html: next });
    });
    return () => {
      cancelled = true;
    };
  }, [code, lang]);
  return { html: stale ? null : (state?.html ?? null) };
}

/** The block reading: one highlighted body and its folded counterpart, from one engine read. */
function useHighlightedBlock(
  code: string,
  lang: string | undefined,
  lineNumbers: boolean,
  fold: boolean,
  firstLineNumber: number,
): { markup: { full: string; folded: string | null } | null } {
  const [state, setState] = useState<{
    code: string;
    lang: string | undefined;
    firstLineNumber: number;
    full: string;
    folded: string | null;
  } | null>(null);
  if (
    state !== null &&
    (state.code !== code || state.lang !== lang || state.firstLineNumber !== firstLineNumber)
  )
    setState(null);
  const stale =
    state !== null &&
    (state.code !== code || state.lang !== lang || state.firstLineNumber !== firstLineNumber);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      renderCodeBlockHtml(code, { lang, lineNumbers, firstLineNumber }),
      fold
        ? foldCodeBlockHtml(code, {
            lang,
            lineNumbers,
            firstLineNumber,
            head: FOLD_HEAD,
            tail: FOLD_TAIL,
          })
        : Promise.resolve(null),
    ]).then(([full, folded]) => {
      if (!cancelled) setState({ code, lang, firstLineNumber, full, folded });
    });
    return () => {
      cancelled = true;
    };
  }, [code, lang, lineNumbers, fold, firstLineNumber]);
  if (stale || state === null) return { markup: null };
  return { markup: { full: state.full, folded: state.folded } };
}

function HighlightedSpan({
  code,
  lang,
  className,
}: {
  readonly code: string;
  readonly lang?: string | undefined;
  readonly className?: string | undefined;
}) {
  const { html } = useHighlighted(code, lang);
  return (
    <span className={className} dangerouslySetInnerHTML={{ __html: html ?? escapeHtml(code) }} />
  );
}

function HighlightedPre({
  code,
  lang,
  className,
}: {
  readonly code: string;
  readonly lang?: string | undefined;
  readonly className?: string | undefined;
}) {
  const { html } = useHighlighted(code, lang);
  return (
    <pre className={className} dangerouslySetInnerHTML={{ __html: html ?? escapeHtml(code) }} />
  );
}

function HighlightedBlock({
  code,
  lang,
  lineNumbers = true,
  fold = false,
  firstLineNumber = 1,
  className,
}: {
  readonly code: string;
  readonly lang?: string | undefined;
  readonly lineNumbers?: boolean | undefined;
  readonly fold?: boolean | undefined;
  /** The window's 1-based first line, so a continuation read's gutter continues the file. */
  readonly firstLineNumber?: number | undefined;
  readonly className?: string | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const { markup } = useHighlightedBlock(code, lang, lineNumbers, fold, firstLineNumber);
  const lineCount = code.trimEnd().split("\n").length;
  const hidden = fold && markup?.folded != null ? lineCount - FOLD_HEAD - FOLD_TAIL : 0;

  if (markup === null) {
    return (
      <pre className={cn(styles.cardScrollRegion, className)}>
        <code>{code}</code>
      </pre>
    );
  }
  return (
    <div className={className}>
      <div
        className={styles.codeBlock}
        data-folded={hidden > 0 && !expanded ? "true" : undefined}
        dangerouslySetInnerHTML={{
          __html: hidden > 0 && !expanded ? (markup.folded as string) : markup.full,
        }}
      />
      {hidden > 0 ? (
        <button
          type="button"
          className={styles.foldToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? `Show fewer lines` : `Show all ${lineCount} lines · ${hidden} hidden`}
        </button>
      ) : null}
    </div>
  );
}

function ReadCard({
  view,
}: {
  readonly view: Extract<FileToolView, { kind: "read" }> | Extract<FileToolView, { kind: "image" }>;
}) {
  const model = readCardModel(view);
  // Upstream draws the committed image from its attachment store; this host serves no image bytes
  // yet (decision D8), so the row states the committed facts — whose line ends with the
  // no-downscale absence this host has — instead of drawing an empty file body.
  if (view.kind === "image") {
    const meta = model.image === null ? null : imageCardMeta(model.image);
    return (
      <div>
        {meta === null ? null : <p className={styles.cardMeta}>{meta}</p>}
        <p className={styles.note}>Image result — preview not shown</p>
      </div>
    );
  }
  if (view.binary) return <p className={styles.note}>Binary file</p>;
  const content = view.lines.map((line) => line.text).join("\n");
  return (
    <div>
      <div className={styles.fileScroll} role="region" aria-label="File contents" tabIndex={0}>
        <HighlightedBlock
          code={content}
          lang={languageForPath(view.path)}
          lineNumbers
          firstLineNumber={model.firstLineNumber}
        />
      </div>
      {model.windowLabel ? <p className={styles.note}>{model.windowLabel}</p> : null}
    </div>
  );
}

function PathsCard({ view }: { readonly view: Extract<FileToolView, { kind: "paths" }> }) {
  if (view.paths.length === 0) return <p className={styles.note}>No paths matched.</p>;
  return (
    <div className={styles.fileScroll} role="region" aria-label="Matching paths" tabIndex={0}>
      {view.paths.map((path, index) => (
        <PathLabel key={`${index}:${path}`} path={path} className={styles.cardPath} />
      ))}
    </div>
  );
}

function EntriesCard({ view }: { readonly view: Extract<FileToolView, { kind: "entries" }> }) {
  if (view.entries.length === 0) return <p className={styles.note}>No entries.</p>;
  return (
    <div className={styles.cardScrollArea}>
      {view.entries.map((entry, index) => (
        <PathLabel
          key={`${index}:${entry.path}`}
          path={entry.kind === "dir" ? `${entry.path}/` : entry.path}
          className={styles.cardPath}
        />
      ))}
    </div>
  );
}

function MatchesCard({ view }: { readonly view: Extract<FileToolView, { kind: "matches" }> }) {
  if (view.groups.length === 0) return <p className={styles.note}>No matches.</p>;
  return (
    <div className={styles.fileScroll} role="region" aria-label="Search matches" tabIndex={0}>
      {view.groups.map((group) => (
        <div key={group.path} className={styles.cardGroup}>
          <PathLabel path={group.path} className={styles.cardGroupPath} />
          {group.matches.map((match, index) => (
            <span key={`${match.lineNumber}:${index}`} className={styles.codeLine}>
              <span className={styles.codeGutter}>{match.lineNumber}</span>
              <HighlightedSpan
                className={styles.codeText}
                code={match.line}
                lang={languageForPath(group.path)}
              />
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function GitStatusCard({ view }: { readonly view: Extract<FileToolView, { kind: "git-status" }> }) {
  return (
    <div className={styles.cardScrollArea}>
      <p className={styles.cardMeta}>
        {view.branch ?? "no branch"} · {view.dirty.length}{" "}
        {view.dirty.length === 1 ? "dirty file" : "dirty files"}
      </p>
      {view.dirty.map((path, index) => (
        <PathLabel key={`${index}:${path}`} path={path} className={styles.cardPath} />
      ))}
    </div>
  );
}

/** A parsed JSON object/array, or null when the text is prose/code. */
function parsedJsonValue(text: string): { readonly value: unknown } | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const value: unknown = JSON.parse(trimmed);
    return { value };
  } catch {
    return null;
  }
}

/**
 * The In half's one root: a structured argument object becomes labelled fields, so even a
 * failed or legacy call never prints a raw JSON argument body. Non-JSON text keeps the
 * highlighted pre it always had.
 */
function InText({ text }: { readonly text: string }) {
  const parsed = parsedJsonValue(text);
  if (parsed !== null && typeof parsed.value === "object") {
    return <ChatToolDetailsCard model={structuredValueCard("Arguments", parsed.value)} />;
  }
  return <HighlightedPre className={styles.inputValue} code={text} lang={languageForText(text)} />;
}

function OutputText({ text }: { readonly text: string }) {
  const parsed = parsedJsonValue(text);
  if (parsed !== null && typeof parsed.value === "object") {
    return <ChatToolDetailsCard model={structuredValueCard("Result", parsed.value)} />;
  }
  return (
    <HighlightedPre className={styles.wrapBreakWord} code={text} lang={languageForText(text)} />
  );
}

/**
 * A code language's banner name, in DSH's lowercase ids: the code row's In surface is
 * labelled `typescript`, never `IN` (`ToolRow.tsx:414-417` renders the program through its
 * `CodeBlock` toolbar). An unknown id passes through unchanged rather than inventing a name.
 */
const CODE_LANGUAGE_LABEL: Record<string, string> = {
  ts: "typescript",
  typescript: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  json: "json",
  md: "markdown",
  markdown: "markdown",
  bash: "bash",
  sh: "shell",
  css: "css",
  html: "html",
};

function codeLanguageLabel(lang: string | undefined): string | null {
  if (lang === undefined || lang.trim() === "") return null;
  return CODE_LANGUAGE_LABEL[lang] ?? lang;
}

function ToolViewCard({ view }: { readonly view: FileToolView }) {
  switch (view.kind) {
    case "read":
    case "image":
      return <ReadCard view={view} />;
    case "diff":
      return <DiffBlock hunks={diffToHunks(view.diff)} />;
    case "paths":
      return <PathsCard view={view} />;
    case "entries":
      return <EntriesCard view={view} />;
    case "matches":
      return <MatchesCard view={view} />;
    case "git-status":
      return <GitStatusCard view={view} />;
    case "git-diff":
      return <pre className={styles.cardScrollArea}>{view.diff}</pre>;
    case "text": {
      // The generic text view is the decoder's last resort (a legacy or unexpected
      // object result), so a JSON object becomes a labelled card here too.
      const parsed = parsedJsonValue(view.text);
      if (parsed !== null && typeof parsed.value === "object") {
        return <ChatToolDetailsCard model={structuredValueCard("Result", parsed.value)} />;
      }
      return (
        <HighlightedPre
          className={styles.cardScrollRegion}
          code={view.text}
          lang={languageForText(view.text)}
        />
      );
    }
  }
}

type FileCardView = Extract<FileToolView, { kind: "read" | "image" | "paths" | "matches" }>;

/** File arguments and results share one card; a missing result states its absence. */
function FileCard({
  view,
  input,
  search,
  emptyText,
}: {
  readonly view?: FileCardView | undefined;
  readonly input: unknown;
  readonly search: boolean;
  readonly emptyText?: string | undefined;
}) {
  const args = asRecord(input);
  const path =
    view?.kind === "read" || view?.kind === "image"
      ? view.path
      : typeof args?.path === "string"
        ? args.path
        : null;
  const pattern = typeof args?.pattern === "string" ? args.pattern : null;
  const include = typeof args?.include === "string" ? args.include : null;
  const recovery = view?.kind === "paths" || view?.kind === "matches" ? searchRecovery(view) : null;
  return (
    <section className={styles.fileCard} aria-label={search ? "Search result" : "Read result"}>
      <div className={styles.fileHead}>
        {path ? <PathLabel path={path} className={styles.filePath} /> : null}
        {search && pattern !== null ? <code className={styles.fileQuery}>{pattern}</code> : null}
        {search && include !== null ? <code className={styles.fileQuery}>{include}</code> : null}
        {search &&
        ((view?.kind === "paths" && view.paths.length > 0) ||
          (view?.kind === "matches" && view.groups.length > 0)) ? (
          <span className={styles.fileMeta}>{searchCardMeta(view)}</span>
        ) : null}
      </div>
      {view ? <ToolViewCard view={view} /> : <p className={styles.note}>{emptyText}</p>}
      {recovery ? (
        <p className={styles.cardRecovery} data-tool-recovery="">
          {recovery}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The Code row (a codemode script): DSH's two surfaces — the program under a toolbar
 * (language, wrapping, copy), then the script's own output under an OUT gutter label
 * (`ToolRow.module.css` `.ioCard`/`.ioSection`). The toolbar is the Markdown code card's
 * shared one, so a one-line program reads like any other code card instead of scrolling
 * sideways. `inCode` has one producer, so this branch cannot capture another row's In/Out
 * vocabulary. The output is DSH's plain code-block text, not the generic Out card: the
 * language banner and the OUT label are this row's own chrome.
 */
function CodeRowBody({
  program,
  isFailed,
  outText,
  fallback,
  emptyText,
}: {
  readonly program: { readonly code: string; readonly lang?: string | undefined };
  readonly isFailed: boolean;
  readonly outText?: string | undefined;
  readonly fallback: string;
  readonly emptyText?: string | undefined;
}) {
  // Wrapped is the Markdown code card's own default, so the program's first paint and its
  // settled reading agree: a long line reflows to the card rather than hiding most of itself
  // behind a horizontal scrollbar.
  const [wrapped, setWrapped] = useState(true);
  const [copied, setCopied] = useState(false);
  const language = codeLanguageLabel(program.lang);
  const onCopy = useCallback(() => {
    if (copied) return;
    void writeClipboard(program.code).then((ok) => {
      // A refused write never claims it copied.
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 1000);
    });
  }, [copied, program.code]);
  return (
    <div className={styles.codeRowBody}>
      <div
        className={styles.codeCard}
        data-code-card=""
        data-code-wrap={wrapped ? "true" : "false"}
      >
        <CodeToolbar
          {...(language === null ? {} : { lang: language })}
          labels={CODE_TOOLBAR_LABELS}
          copyLabel="Copy"
          copiedLabel="Copied"
          copied={copied}
          wrapped={wrapped}
          onWrap={() => setWrapped((value) => !value)}
          onCopy={onCopy}
        />
        <HighlightedBlock code={program.code} lang={program.lang} fold />
      </div>
      {outText !== undefined ? (
        <div className={styles.ioCard} data-code-out="">
          <div className={styles.ioSection}>
            <span className={styles.ioLabel}>OUT</span>
            <div className={styles.ioValue} data-error={isFailed || undefined}>
              <pre className={styles.ioText}>{outText}</pre>
            </div>
          </div>
        </div>
      ) : isFailed ? (
        <p className={styles.wrapBreakWord}>{fallback}</p>
      ) : emptyText ? (
        <p className={styles.note}>{emptyText}</p>
      ) : null}
    </div>
  );
}

export function ToolCallBody({
  isFailed,
  details,
  inText,
  inCode,
  outText,
  outView,
  fileInput,
  fileToolName,
  diffOnly = false,
  stdout,
  stderr,
  truncated = false,
  distinctError,
  emptyText,
  fallback = "Failed.",
  terminal,
  lsp,
  terminalView,
}: ToolCallBodyProps) {
  // The decoded `lsp` card is self-contained — its title is the row's label and its body is
  // the result — so it replaces the In/Out body the way the terminal card does. A call the
  // model refused reaches the paths below unchanged.
  if (lsp) return <ChatLspCard model={lsp} />;
  // The decoded terminal card is the whole body; a failure view is not a card, so the row's
  // own failure text stays in place below.
  if (terminalView !== undefined && terminalView !== null && isTerminalCardView(terminalView))
    return <ChatTerminalCard model={terminalView} />;
  // A file change's diff is the whole body: it already names the file and every changed
  // line, so the same change restated as `In` JSON under an `Out` title adds nothing. A
  // call with no diff keeps the generic vocabulary, so a failure still states its
  // arguments and sentence.
  if (diffOnly && outView?.kind === "diff") return <ToolViewCard view={outView} />;
  if (
    outView &&
    (outView.kind === "read" ||
      outView.kind === "image" ||
      outView.kind === "paths" ||
      outView.kind === "matches")
  ) {
    return (
      <>
        <FileCard
          view={outView}
          input={fileInput}
          search={outView.kind === "paths" || outView.kind === "matches"}
        />
        {distinctError ? <p className={styles.wrapBreakWord}>{distinctError}</p> : null}
      </>
    );
  }
  const readCall = fileToolName === "read" || fileToolName === "read_file";
  const searchCall = fileToolName === "glob_files" || fileToolName === "grep_files";
  const fileArgs = asRecord(fileInput);
  if (
    !outView &&
    !outText &&
    (readCall || searchCall) &&
    fileArgs &&
    (typeof fileArgs.path === "string" || typeof fileArgs.pattern === "string")
  ) {
    return (
      <>
        <FileCard
          input={fileInput}
          search={searchCall}
          emptyText={emptyText ?? (isFailed ? fallback : "No recorded result.")}
        />
        {distinctError ? <p className={styles.wrapBreakWord}>{distinctError}</p> : null}
      </>
    );
  }
  // The Code row (a codemode script) owns its own two surfaces; see `CodeRowBody`.
  if (inCode !== undefined) {
    return (
      <CodeRowBody
        program={inCode}
        isFailed={isFailed}
        {...(outText !== undefined ? { outText } : {})}
        fallback={fallback}
        {...(emptyText !== undefined ? { emptyText } : {})}
      />
    );
  }
  // The card owns the terminal surface when it is present, so the In/Out shape and the loose
  // terminal branch are the other rows' path only.
  const hasTerminal =
    terminal === undefined &&
    !details &&
    !outView &&
    !outText &&
    (stdout !== undefined || stderr !== undefined);
  const hasOut = Boolean(details || outView || outText || hasTerminal || distinctError);

  return (
    <>
      {terminal === undefined ? (
        <>
          {inText ? (
            <div>
              <p className={styles.inputLabel}>In</p>
              <InText text={inText} />
            </div>
          ) : null}
          {hasOut ? (
            <div>
              <p className={styles.outputLabel}>Out</p>
              {details ? (
                <ChatToolDetailsCard model={details} />
              ) : outView ? (
                <ToolViewCard view={outView} />
              ) : outText ? (
                <OutputText text={outText} />
              ) : null}
              {hasTerminal ? (
                <TerminalBlock
                  output={stdout ?? ""}
                  {...(stderr !== undefined ? { errorOutput: stderr } : {})}
                  truncated={truncated}
                  capText={terminalCapText}
                  {...(emptyText !== undefined ? { emptyText } : {})}
                />
              ) : null}
              {truncated && !hasTerminal ? <p className={styles.note}>Output truncated</p> : null}
              {distinctError ? <p className={styles.wrapBreakWord}>{distinctError}</p> : null}
            </div>
          ) : isFailed ? (
            <p className={styles.wrapBreakWord}>{fallback}</p>
          ) : emptyText ? (
            <p className={styles.note}>{emptyText}</p>
          ) : null}
        </>
      ) : (
        <>
          {/* The card is the whole shell body — the command rides its head, and the In/Out
              labels do not render for this row. A distinct error is still stated under the
              card, because the card's body shows the raw output, not the failure's own
              sentence. */}
          <TerminalBlock capText={terminalCapText} {...terminal} />
          {distinctError ? <p className={styles.wrapBreakWord}>{distinctError}</p> : null}
        </>
      )}
    </>
  );
}
