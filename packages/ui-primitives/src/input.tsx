import { Input as InputPrimitive } from "@base-ui/react/input";
import clsx from "clsx";
import type * as React from "react";

import styles from "./input.module.css";

export function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={clsx(styles.input, className)}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea data-slot="textarea" className={clsx(styles.textarea, className)} {...props} />;
}
