import { useCallback, useState } from "react";
import { Link } from "react-router";
import { Button, IconChevronLeftMedium, writeClipboard } from "@durable-agents/ui-primitives";

import styles from "./settings-page-header.module.css";

export interface SettingsPageHeaderProps {
  readonly title: string;
  readonly description?: string;
  /**
   * The host's `settings.json` path. Absent hides the copy action — the
   * browser-local pages (Appearance) have no host settings document to point at.
   */
  readonly path?: string;
  /** The page's apply note: one paragraph after the description. */
  readonly note?: string;
}

/**
 * Every section's title block, plus the one settings-document action: the path of
 * the host's `settings.json`, shown and copied to the clipboard. Copy-path only —
 * the host never spawns an OS editor, so there is no "open" affordance. The back
 * link is the hub's one return path: a staged draft is discarded on navigation
 * because nothing is written until Save.
 */
export function SettingsPageHeader({ title, description, path, note }: SettingsPageHeaderProps) {
  const [copied, setCopied] = useState(false);

  const copyPath = useCallback(async () => {
    if (path === undefined) return;
    const accepted = await writeClipboard(path);
    if (!accepted) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }, [path]);

  return (
    <header className={styles.header}>
      <div className={styles.topLine}>
        <Link to="/dashboard/settings" className={styles.back} aria-label="Back to settings">
          <IconChevronLeftMedium className={styles.backIcon} />
          <span>Back</span>
        </Link>
        {path === undefined ? null : (
          <div className={styles.action}>
            <span className={styles.path} title={path}>
              {path}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyPath()}>
              {copied ? "Copied" : "Copy path"}
            </Button>
          </div>
        )}
      </div>
      <h1 className={styles.title}>{title}</h1>
      {description === undefined ? null : <p className={styles.description}>{description}</p>}
      {note === undefined ? null : <p className={styles.note}>{note}</p>}
    </header>
  );
}
