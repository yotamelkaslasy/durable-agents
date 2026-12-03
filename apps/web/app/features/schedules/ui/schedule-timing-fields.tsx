import { useId, useSyncExternalStore } from "react";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  Textarea,
} from "@durable-agents/ui-primitives";
import { TIMING_KINDS, type TimingDraft } from "../schedule-timing-input.ts";
import { ScheduleChoiceField } from "./schedule-choice-field.tsx";
import styles from "./schedule-editor.module.css";
// The platform zone has no change event. React checks its primitive snapshot after hydration
// (and on later renders), while the server/first hydration snapshot remains absent.
const subscribeZone = () => () => {};
const readBrowserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const readServerZone = () => undefined;
const labels = {
  at: "Once",
  after: "Delay",
  every: "Interval",
  daily: "Daily",
  weekly: "Weekly",
  cron: "Cron",
  rrule: "RRULE",
};
export function ScheduleTimingFields({
  value,
  onChange,
  disabled = false,
}: {
  value: TimingDraft;
  onChange: (value: TimingDraft) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const suggestedZone = useSyncExternalStore(subscribeZone, readBrowserZone, readServerZone);
  const field = (
    key: Exclude<keyof TimingDraft, "kind">,
    label: string,
    placeholder?: string,
    type = "text",
  ) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${key}`}>{label}</FieldLabel>
      <Input
        id={`${id}-${key}`}
        type={type}
        value={value[key]}
        placeholder={placeholder}
        onChange={(event) => onChange({ ...value, [key]: event.currentTarget.value })}
      />
    </Field>
  );
  return (
    <FieldSet disabled={disabled} className={styles.section}>
      <FieldLegend>Timing</FieldLegend>
      <FieldDescription>Set when this instruction should be delivered.</FieldDescription>
      <div className={styles.timingFields}>
        <ScheduleChoiceField
          label="Timing kind"
          value={value.kind}
          disabled={disabled}
          options={TIMING_KINDS.map((kind) => ({ value: kind, label: labels[kind] }))}
          onChange={(kind) => onChange({ ...value, kind })}
        />
        {value.kind === "at" && (
          <>
            {field("at", "Once instant (explicit UTC offset)", "2027-01-01T09:00:00+02:00")}
            <FieldDescription>
              Enter RFC 3339 with seconds and Z or an explicit offset. This first version does not
              convert an unqualified local time.
            </FieldDescription>
          </>
        )}
        {(value.kind === "after" || value.kind === "every") &&
          field(
            "seconds",
            value.kind === "after" ? "Delay seconds (minimum 1)" : "Interval seconds (minimum 60)",
            undefined,
            "number",
          )}
        {(value.kind === "daily" || value.kind === "weekly") &&
          field("time", "Time (HH:mm)", "09:00", "time")}
        {value.kind === "weekly" && field("weekdays", "Weekdays (1–7, Monday–Sunday)", "1,3,5")}
        {value.kind === "cron" && field("expression", "Cron expression", "0 9 * * *")}
        {(value.kind === "daily" || value.kind === "weekly" || value.kind === "cron") && (
          <>
            {field("timeZone", "IANA time zone", "Asia/Jerusalem")}
            {suggestedZone && (
              <FieldDescription>
                Browser zone suggestion: {suggestedZone}. Enter your intended zone explicitly.
              </FieldDescription>
            )}
          </>
        )}
        {value.kind === "rrule" && (
          <Field>
            <FieldLabel htmlFor={`${id}-rrule`}>RRULE with explicit-zone or UTC DTSTART</FieldLabel>
            <Textarea
              id={`${id}-rrule`}
              className={styles.rule}
              value={value.rrule}
              placeholder={"DTSTART:20270101T090000Z\nRRULE:FREQ=DAILY"}
              onChange={(event) => onChange({ ...value, rrule: event.currentTarget.value })}
            />
          </Field>
        )}
      </div>
      <FieldDescription>
        The host validates the rule and future occurrences. Delivery requires the host to be
        running.
      </FieldDescription>
    </FieldSet>
  );
}
