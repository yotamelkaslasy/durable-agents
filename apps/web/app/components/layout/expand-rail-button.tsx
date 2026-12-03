import { IconPanelLeftRegular } from "@durable-agents/ui-primitives";

import { cn } from "../../lib/cn.ts";
import styles from "./expand-rail-button.module.css";

export interface ExpandRailButtonProps {
  onExpand: () => void;
  className?: string | undefined;
}

/**
 * The conversation header's corner control: 28px, shown only while the rail is collapsed and the
 * route has a rail at all. Ported from the reference's `components/layout/expand-rail-button.tsx`
 * and its sheet (`expand-rail-button.module.css:3-25`); the reference's own header renders it only
 * when `rightbar.requested` is false.
 *
 * The source declares `aria-keyshortcuts="Control+Shift+B"` but binds no key handler anywhere in
 * the reference, so that dead attribute is not copied (PLAN.md §1 rule 7).
 */
export function ExpandRailButton({ onExpand, className }: ExpandRailButtonProps) {
  return (
    <button
      type="button"
      className={cn(styles.expandButton, className)}
      data-sidebar-right-expand=""
      aria-label="Open panel"
      onClick={onExpand}
    >
      <IconPanelLeftRegular className={styles.expandGlyph} />
    </button>
  );
}
