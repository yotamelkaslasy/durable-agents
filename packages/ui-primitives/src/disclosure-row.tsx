import { IconChevronRightRegular } from "./icons/index.ts";
import clsx from "clsx";
import type { ReactNode } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible.tsx";
import styles from "./disclosure-row.module.css";

export interface DisclosureRowProps {
  label: ReactNode;
  children: ReactNode;
  trailing?: ReactNode | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  className?: string | undefined;
}

export function DisclosureRow({
  label,
  children,
  trailing,
  open,
  defaultOpen,
  onOpenChange,
  className,
}: DisclosureRowProps) {
  return (
    <Collapsible
      {...(open === undefined ? {} : { open })}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
      className={clsx(styles.disclosureRow, className)}
    >
      <CollapsibleTrigger data-slot="disclosure-row-trigger" className={styles.trigger}>
        {/* The 16px box keeps the gutter even for a caller that leads with a
            state mark instead of the chevron. */}
        <span className={styles.leading}>
          <IconChevronRightRegular className={styles.chevron} />
        </span>
        <span className={styles.label}>{label}</span>
        {trailing === undefined ? null : <span className={styles.trailing}>{trailing}</span>}
      </CollapsibleTrigger>
      <CollapsibleContent data-slot="disclosure-row-content" className={styles.content}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
