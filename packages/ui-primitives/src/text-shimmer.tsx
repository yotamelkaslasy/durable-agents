import clsx from "clsx";
import { createContext, memo, useContext, type ReactNode } from "react";

import styles from "./text-shimmer.module.css";

const DecorativeCopy = createContext<boolean | undefined>(undefined);

export interface TextShimmerProps {
  /** Text or presentational children. Nested TextShimmer instances share the outer animation. */
  children: ReactNode;
  /** Whether to animate; nested instances inherit the containing row's activity. */
  active?: boolean | undefined;
  className?: string | undefined;
  /** Layout class applied equally to the base and decorative content. */
  contentClassName?: string | undefined;
}

function TextContent({
  children,
  className,
}: {
  children: ReactNode;
  className?: string | undefined;
}) {
  const decorative = useContext(DecorativeCopy);
  const generated = decorative === true && typeof children === "string";
  return (
    <span
      className={clsx(styles.text, className)}
      data-shimmer-text={generated ? children : undefined}
    >
      {generated ? null : children}
    </span>
  );
}

/**
 * Render text with a streaming highlight sweep while the real text stays
 * selectable and accessible. Active rows also render an inert, clipped
 * decorative copy the sweep animates over; string children become CSS
 * generated content there, so they never enter the accessible tree. Nested
 * instances inherit the outer animation. Keep icons outside and supply only
 * presentation — active composite children render twice. Mark decorative
 * separators with `data-shimmer-decoration` so their fill follows the sweep.
 */
export const TextShimmer = memo(function TextShimmer({
  children,
  active = false,
  className,
  contentClassName,
}: TextShimmerProps) {
  const decorative = useContext(DecorativeCopy);
  if (decorative !== undefined) return <TextContent className={className}>{children}</TextContent>;
  const content = typeof children === "string" ? <TextContent>{children}</TextContent> : children;
  return (
    <span className={clsx(styles.root, className)} data-shimmer={active || undefined}>
      <DecorativeCopy.Provider value={false}>
        <span className={clsx(styles.content, contentClassName)}>{content}</span>
      </DecorativeCopy.Provider>
      {active ? (
        <span className={styles.decoration} aria-hidden="true" inert>
          <span className={styles.sweep}>
            <DecorativeCopy.Provider value>
              <span className={clsx(styles.content, styles.highlight, contentClassName)}>
                {content}
              </span>
            </DecorativeCopy.Provider>
          </span>
        </span>
      ) : null}
    </span>
  );
});
