import { PathLabel } from "@durable-agents/ui-primitives";

import styles from "./chat-lsp-card.module.css";
import {
  assertNeverResult,
  LSP_NO_HOVER,
  LSP_NO_RESULTS,
  LSP_NO_SYMBOLS,
  type LspDiagnosticsView,
  type LspHoverView,
  type LspLocationsView,
  type LspResultView,
  type LspRowModel,
  type LspSymbolsView,
} from "./lsp-row.js";

/**
 * The committed `lsp` call's card, ported from upstream's presentation of the same call
 * (`packages/lsp/tool-lsp/src/render.ts:184-190`): a search-kind card whose title carries
 * the operation and, for a cursor query, the one-based location, rendered here with the body
 * upstream's model-facing text would carry (`formatLocations`/`formatHover`, `render.ts:85-120`).
 * Navigation locations keep upstream's file grouping and one-based `line:character` reading;
 * a hover keeps its normalized text; diagnostics list severity, `path:line:character` and the
 * message; the two no-result lines are upstream's own words.
 *
 * The card derives nothing — `lspRowModel` has already resolved every display path and
 * converted every coordinate — so a payload the model refused never reaches it, and the
 * caller keeps the row's raw In/Out text instead.
 */
export function ChatLspCard({ model }: { readonly model: LspRowModel }) {
  return (
    <div className={styles.card} data-tool-lsp="">
      <div className={styles.head}>
        <span className={styles.title}>{model.title}</span>
      </div>
      {model.result === null ? null : <ResultBody result={model.result} path={model.path} />}
    </div>
  );
}

/** One exhaustive body per result arm; a new arm is a compile error via `assertNeverResult`. */
function ResultBody({ result, path }: { readonly result: LspResultView; readonly path: string }) {
  switch (result.kind) {
    case "locations":
      return <LocationsBody view={result} />;
    case "hover":
      return <HoverBody view={result} />;
    case "diagnostics":
      return <DiagnosticsBody view={result} path={path} />;
    case "symbols":
      return <SymbolsBody view={result} />;
    default:
      return assertNeverResult(result);
  }
}

function LocationsBody({ view }: { readonly view: LspLocationsView }) {
  if (view.groups.length === 0) return <p className={styles.note}>{LSP_NO_RESULTS}</p>;
  return (
    <div className={styles.groups}>
      {view.groups.map((group) => (
        <div key={group.path} className={styles.group} data-tool-lsp-group="">
          <PathLabel path={group.path} className={styles.groupPath} />
          {group.locations.map((location, index) => (
            <span
              key={`${location.line}:${location.character}:${index}`}
              className={styles.location}
              data-tool-lsp-location=""
            >
              {location.line}:{location.character}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function HoverBody({ view }: { readonly view: LspHoverView }) {
  if (view.contents === null) return <p className={styles.note}>{LSP_NO_HOVER}</p>;
  return <pre className={styles.hoverBody}>{view.contents}</pre>;
}

function SymbolsBody({ view }: { readonly view: LspSymbolsView }) {
  if (view.entries.length === 0) return <p className={styles.note}>{LSP_NO_SYMBOLS}</p>;
  return (
    <div className={styles.symbols}>
      {view.entries.map((entry, index) => (
        <div
          key={`${entry.line}:${entry.character}:${index}`}
          className={styles.symbol}
          data-tool-lsp-symbol=""
          data-depth={entry.depth}
        >
          <span className={styles.symbolKind}>{entry.kind}</span>
          <span className={styles.symbolName}>{entry.name}</span>
          <span className={styles.symbolLocation}>
            {entry.line}:{entry.character}
          </span>
        </div>
      ))}
      {view.truncated === null ? null : (
        <p className={styles.note}>
          … {view.truncated.count} deeper symbol{view.truncated.count === 1 ? "" : "s"} omitted.
        </p>
      )}
    </div>
  );
}

function DiagnosticsBody({
  view,
  path,
}: {
  readonly view: LspDiagnosticsView;
  readonly path: string;
}) {
  if (view.entries.length === 0) return <p className={styles.note}>No diagnostics.</p>;
  return (
    <div className={styles.diagnostics}>
      {view.entries.map((entry, index) => (
        <div
          key={`${entry.line}:${entry.character}:${index}`}
          className={styles.diagnostic}
          data-tool-lsp-diagnostic=""
          data-severity={entry.severity}
        >
          <span className={styles.severity}>{entry.severity}</span>
          <span className={styles.diagnosticLocation}>
            {path}:{entry.line}:{entry.character}
          </span>
          <span className={styles.diagnosticMessage}>{entry.message}</span>
          {entry.code === null ? null : <span className={styles.diagnosticCode}>{entry.code}</span>}
        </div>
      ))}
    </div>
  );
}
