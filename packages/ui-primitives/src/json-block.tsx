import { useMemo, useState } from "react";
import clsx from "clsx";

import { IconChevronDownRegular, IconChevronRightRegular } from "./icons/index.ts";

import styles from "./json-block.module.css";

/** Characters the open body renders before the truncation label takes over. */
const MAX_CHARS = 20_000;

/**
 * A collapsible JSON block (upstream's JsonBlock, adapted): dc renders already-
 * serialized tool text, so the block takes the string body rather than a
 * payload it would have to stringify. The consumer is the tool-call body's
 * JSON-shaped Out arm — the text parses as JSON, the block gives it the
 * collapse and the display cap instead of a flat highlighted pre.
 */
export function JsonBlock({
  label,
  body,
  defaultOpen = false,
  truncatedLabel,
  className,
}: {
  label: string;
  body: string;
  defaultOpen?: boolean;
  /** Footer appended when the body exceeds the char cap, given the full length. */
  truncatedLabel: (total: number) => string;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const shown = useMemo(() => {
    if (!open) return "";
    return body.length > MAX_CHARS
      ? body.slice(0, MAX_CHARS) + "\n" + truncatedLabel(body.length)
      : body;
  }, [open, body, truncatedLabel]);
  return (
    <div className={clsx(styles.root, className)}>
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <IconChevronDownRegular /> : <IconChevronRightRegular />} {label}
      </button>
      {open ? <pre className={styles.body}>{shown}</pre> : null}
    </div>
  );
}
