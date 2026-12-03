import clsx from "clsx";
import { useMemo } from "react";
import type * as React from "react";

import { Label } from "./label.tsx";
import { Separator } from "./separator.tsx";
import styles from "./field.module.css";

export type FieldOrientation = "vertical" | "horizontal" | "responsive";

export function FieldSet({ className, ...props }: React.ComponentProps<"fieldset">) {
  return <fieldset data-slot="field-set" className={clsx(styles.set, className)} {...props} />;
}

export interface FieldLegendProps extends React.ComponentProps<"legend"> {
  variant?: "legend" | "label";
}

export function FieldLegend({ className, variant = "legend", ...props }: FieldLegendProps) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={clsx(styles.legend, className)}
      {...props}
    />
  );
}

export function FieldGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-group" className={clsx(styles.group, className)} {...props} />;
}

export interface FieldProps extends React.ComponentProps<"div"> {
  orientation?: FieldOrientation;
}

/**
 * One labelled control. Orientation is `data-orientation`; an invalid field is
 * `data-invalid`, which is what turns the text destructive.
 */
export function Field({ className, orientation = "vertical", ...props }: FieldProps) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      className={clsx(styles.field, className)}
      {...props}
    />
  );
}

export function FieldContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-content" className={clsx(styles.content, className)} {...props} />;
}

export function FieldLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return <Label data-slot="field-label" className={clsx(styles.label, className)} {...props} />;
}

export function FieldTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-title" className={clsx(styles.title, className)} {...props} />;
}

export function FieldDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p data-slot="field-description" className={clsx(styles.description, className)} {...props} />
  );
}

export function FieldSeparator({ children, className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="field-separator"
      data-content={Boolean(children) || undefined}
      className={clsx(styles.separator, className)}
      {...props}
    >
      <Separator className={styles.separatorLine} />
      {children && (
        <span className={styles.separatorContent} data-slot="field-separator-content">
          {children}
        </span>
      )}
    </div>
  );
}

export interface FieldErrorProps extends React.ComponentProps<"div"> {
  errors?: Array<{ message?: string } | undefined>;
}

/**
 * The field's error slot. `errors` is de-duplicated by message; one message
 * renders as text and several as a list. Nothing renders when there is none, so
 * a caller may mount it unconditionally.
 */
export function FieldError({ className, children, errors, ...props }: FieldErrorProps) {
  const content = useMemo(() => {
    if (children) return children;
    if (!errors?.length) return null;

    const uniqueErrors = [...new Map(errors.map((error) => [error?.message, error])).values()];
    if (uniqueErrors.length === 1) return uniqueErrors[0]?.message;

    return (
      <ul className={styles.errorList}>
        {uniqueErrors.map((error, index) => error?.message && <li key={index}>{error.message}</li>)}
      </ul>
    );
  }, [children, errors]);

  if (!content) return null;

  return (
    <div role="alert" data-slot="field-error" className={clsx(styles.error, className)} {...props}>
      {content}
    </div>
  );
}
