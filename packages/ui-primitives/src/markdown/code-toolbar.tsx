/** Shared language, wrapping, and clipboard controls for code cards. */

import type { ReactNode } from "react";
import { supportsHighlighting } from "./highlight.ts";
import css from "./code-card.module.css";

/** Localized language fallback and wrapping actions supplied by the card owner. */
export interface CodeToolbarLabels {
  /** Title for an absent or unsupported language. */
  codeLabel: string;
  /** Action that enables wrapping. */
  wrapLabel: string;
  /** Action that preserves source columns with horizontal scrolling. */
  unwrapLabel: string;
}

export interface CodeToolbarProps {
  lang?: string | undefined;
  title?: string | undefined;
  status?: string | undefined;
  labels: CodeToolbarLabels;
  copyLabel: string;
  copiedLabel: string;
  copied: boolean;
  wrapped: boolean;
  onCopy?: (() => void) | undefined;
  onWrap?: (() => void) | undefined;
}

function CopyGlyph(): ReactNode {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none">
      <rect x="5.5" y="5.5" width="9" height="9" rx="1.5" stroke="currentColor" />
      <path
        d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"
        stroke="currentColor"
      />
    </svg>
  );
}

function CheckGlyph(): ReactNode {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeLinecap="square" />
    </svg>
  );
}

function WrapGlyph({ wrapped }: { wrapped: boolean }): ReactNode {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none">
      <path d="M2 4h12M2 12h5" stroke="currentColor" strokeLinecap="square" />
      <path d="M2 8h9.5a2.5 2.5 0 0 1 0 5H9" stroke="currentColor" strokeLinecap="square" />
      {wrapped ? (
        <path d="M10.5 11 9 13l1.5 2" stroke="currentColor" strokeLinecap="square" />
      ) : (
        <path d="M9 9.5 11 11l-2 1.5" stroke="currentColor" strokeLinecap="square" />
      )}
    </svg>
  );
}

/**
 * Render a language label and keyboard-accessible actions. The wrap control is
 * a toggle: `aria-pressed` carries the state and the label names the action.
 */
export function CodeToolbar({
  lang,
  title,
  status,
  labels,
  copyLabel,
  copiedLabel,
  copied,
  wrapped,
  onCopy,
  onWrap,
}: CodeToolbarProps) {
  const clipboardLabel = copied ? copiedLabel : copyLabel;
  return (
    <div className={css.header} data-code-block-banner>
      <div className={css.heading}>
        <span className={css.language}>{supportsHighlighting(lang) ? lang : labels.codeLabel}</span>
        {title !== undefined && (
          <span className={css.title} title={title}>
            {title}
          </span>
        )}
      </div>
      <div className={css.actions}>
        {status !== undefined && <span className={css.status}>{status}</span>}
        {onWrap !== undefined && (
          <button
            type="button"
            className={css.action}
            aria-label={wrapped ? labels.unwrapLabel : labels.wrapLabel}
            aria-pressed={wrapped}
            onClick={onWrap}
          >
            <WrapGlyph wrapped={wrapped} />
          </button>
        )}
        {onCopy !== undefined && (
          <button type="button" className={css.action} aria-label={clipboardLabel} onClick={onCopy}>
            {copied ? <CheckGlyph /> : <CopyGlyph />}
          </button>
        )}
      </div>
    </div>
  );
}
