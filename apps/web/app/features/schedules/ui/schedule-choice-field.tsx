import { useId } from "react";
import {
  Field,
  FieldLabel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@durable-agents/ui-primitives";

/** Feature-local labelled choice: an empty draft stays empty until explicitly chosen. */
export function ScheduleChoiceField<Value extends string>({
  label,
  value,
  options,
  placeholder,
  disabled = false,
  required = false,
  onChange,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<{ value: Value; label: string }>;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  onChange: (value: Value) => void;
}) {
  const id = useId();
  return (
    <Field data-disabled={disabled || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        value={value || null}
        disabled={disabled}
        required={required}
        onValueChange={(next) => {
          const option = options.find((item) => item.value === next);
          if (option) onChange(option.value);
        }}
      >
        <SelectTrigger id={id}>
          {options.find((option) => option.value === value)?.label ?? placeholder}
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
