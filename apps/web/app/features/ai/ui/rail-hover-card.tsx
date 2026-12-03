import { PreviewCard as PreviewCardPrimitive } from "@base-ui/react/preview-card";
import clsx from "clsx";

import styles from "./rail-hover-card.module.css";

/**
 * The rail's hover/focus preview card: the base-ui PreviewCard shell with this repo's
 * surface material and placement. It is feature-local rather than a primitives-package
 * export because the rail is its only consumer.
 *
 * Two cards use it: the session row card (recorded status, age, the archived line) and
 * the workspace header card (title, home-abbreviated path, creation time, copy-path
 * activation). The surface is the shared `--da-hovercard-bg` / `--da-elevation-panel`
 * material; each card supplies only its body and an optional width class.
 */
export function RailHoverCard(props: PreviewCardPrimitive.Root.Props) {
  return <PreviewCardPrimitive.Root data-slot="hover-card" {...props} />;
}

export function RailHoverCardTrigger(props: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />;
}

interface RailHoverCardContentProps
  extends
    PreviewCardPrimitive.Popup.Props,
    Pick<PreviewCardPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset"> {}

export function RailHoverCardContent({
  className,
  side = "right",
  sideOffset = 8,
  align = "start",
  alignOffset = 0,
  ...props
}: RailHoverCardContentProps) {
  return (
    <PreviewCardPrimitive.Portal data-slot="hover-card-portal">
      <PreviewCardPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className={styles.positioner}
      >
        <PreviewCardPrimitive.Popup
          data-slot="hover-card-content"
          className={clsx(styles.card, className)}
          {...props}
        />
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  );
}
