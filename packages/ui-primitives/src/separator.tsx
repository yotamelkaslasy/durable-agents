import { Separator as SeparatorPrimitive } from "@base-ui/react/separator";
import clsx from "clsx";

import styles from "./separator.module.css";

export function Separator({
  className,
  orientation = "horizontal",
  ...props
}: SeparatorPrimitive.Props) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      className={clsx(styles.separator, className)}
      {...props}
    />
  );
}
