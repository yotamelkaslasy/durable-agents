import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import clsx from "clsx";
import type * as React from "react";

import styles from "./scroll-area.module.css";

export interface ScrollAreaProps extends ScrollAreaPrimitive.Root.Props {
  orientation?: "horizontal" | "vertical";
}

/** A styled scroll container. The bar is base-ui's; the look is the sheet's. */
export function ScrollArea({ className, children, ...props }: ScrollAreaProps) {
  return (
    <ScrollAreaPrimitive.Root
      data-slot="scroll-area"
      className={clsx(styles.root, className)}
      {...props}
    >
      <ScrollAreaPrimitive.Viewport data-slot="scroll-area-viewport" className={styles.viewport}>
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

export interface ScrollBarProps extends ScrollAreaPrimitive.Scrollbar.Props {
  orientation?: "horizontal" | "vertical";
}

export function ScrollBar({ className, orientation = "vertical", ...props }: ScrollBarProps) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      orientation={orientation}
      className={clsx(styles.scrollbar, className)}
      {...props}
    >
      <ScrollAreaPrimitive.Thumb data-slot="scroll-area-thumb" className={styles.thumb} />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

export type ScrollAreaViewportProps = React.ComponentProps<typeof ScrollAreaPrimitive.Viewport>;
