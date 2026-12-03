import { useId, useState } from "react";
import {
  hostSettingsDefaults,
  JOB_WAIT_TIMEOUT_MAX_MS,
  TERMINAL_MAX_RESULT_BYTES_MAX,
  TERMINAL_MAX_RESULT_BYTES_MIN,
  TERMINAL_SCROLLBACK_LINES_MAX,
  TERMINAL_SCROLLBACK_LINES_MIN,
  TERMINAL_SEND_TIMEOUT_MS_MAX,
  TERMINAL_SEND_TIMEOUT_MS_MIN,
  type SettingsPatch,
} from "@durable-agents/contracts";
import { Input } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { parseIntegerInRange } from "../controls.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

/** The schema's `minimum: 1` for both waits has no exported constant. */
const JOB_WAIT_TIMEOUT_MIN_MS = 1;

const WAIT_ORDER_PROBLEM = "The default wait must not exceed the maximum wait.";

const PAGE_NOTE =
  "Scrollback and send timeout apply to terminals you open after the Save; a terminal already open keeps the bound it started with. The result cap applies at the next terminal result; the waits at the next job_output wait.";

function grouped(value: number): string {
  return value.toLocaleString("en-US").replaceAll(",", " ");
}

interface NumberRowProps {
  readonly field: string;
  readonly label: string;
  readonly hint?: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  readonly fallback: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** One whole-number row: the draft text, its range refusal, and a draft-writing reset. */
function NumberRow({
  field,
  label,
  hint,
  unit,
  min,
  max,
  fallback,
  value,
  onChange,
}: NumberRowProps) {
  const errorId = useId();
  const invalid = parseIntegerInRange(value, min, max) === null;
  return (
    <SettingsOverrideRow
      field={field}
      label={label}
      {...(hint === undefined ? {} : { hint })}
      overridden={value.trim() !== String(fallback)}
      onReset={() => onChange(String(fallback))}
    >
      <label className={page.field}>
        <span className={page.fieldLabel}>{unit}</span>
        <Input
          aria-label={label}
          inputMode="numeric"
          value={value}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        {invalid ? (
          <span className={page.fieldError} id={errorId}>
            Use a whole number from {grouped(min)} to {grouped(max)}.
          </span>
        ) : null}
      </label>
    </SettingsOverrideRow>
  );
}

/**
 * Terminal & jobs: the persistent-terminal bounds and the `job_output` waits.
 *
 * Every row keeps its draft as text and is checked before the wire; the host
 * validates each bound again and its refusal is shown verbatim. Reset writes the
 * shipped default into the draft, so Save is still the one write.
 */
export function TerminalJobsSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const { terminal, jobs } = view.settings;
  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);
  const [scrollback, setScrollback] = useState(String(terminal.scrollbackLines));
  const [resultBytes, setResultBytes] = useState(String(terminal.maxResultBytes));
  const [sendTimeout, setSendTimeout] = useState(String(terminal.sendTimeoutMs));
  const [wait, setWait] = useState(String(jobs.waitTimeoutMs));
  const [maxWait, setMaxWait] = useState(String(jobs.maxWaitTimeoutMs));
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const nextScrollback = parseIntegerInRange(
    scrollback,
    TERMINAL_SCROLLBACK_LINES_MIN,
    TERMINAL_SCROLLBACK_LINES_MAX,
  );
  const nextResultBytes = parseIntegerInRange(
    resultBytes,
    TERMINAL_MAX_RESULT_BYTES_MIN,
    TERMINAL_MAX_RESULT_BYTES_MAX,
  );
  const nextSendTimeout = parseIntegerInRange(
    sendTimeout,
    TERMINAL_SEND_TIMEOUT_MS_MIN,
    TERMINAL_SEND_TIMEOUT_MS_MAX,
  );
  const nextWait = parseIntegerInRange(wait, JOB_WAIT_TIMEOUT_MIN_MS, JOB_WAIT_TIMEOUT_MAX_MS);
  const nextMaxWait = parseIntegerInRange(
    maxWait,
    JOB_WAIT_TIMEOUT_MIN_MS,
    JOB_WAIT_TIMEOUT_MAX_MS,
  );
  // The draft holds both waits, so a cap and its default raised together are compared
  // with each other, not with the stored pair.
  const orderProblem =
    nextWait !== null && nextMaxWait !== null && nextWait > nextMaxWait ? WAIT_ORDER_PROBLEM : null;

  async function onSave() {
    if (pending || orderProblem !== null) return;
    if (
      nextScrollback === null ||
      nextResultBytes === null ||
      nextSendTimeout === null ||
      nextWait === null ||
      nextMaxWait === null
    ) {
      return;
    }
    const terminalPatch: NonNullable<SettingsPatch["terminal"]> = {
      ...(nextScrollback === terminal.scrollbackLines ? {} : { scrollbackLines: nextScrollback }),
      ...(nextResultBytes === terminal.maxResultBytes ? {} : { maxResultBytes: nextResultBytes }),
      ...(nextSendTimeout === terminal.sendTimeoutMs ? {} : { sendTimeoutMs: nextSendTimeout }),
    };
    const jobsPatch: NonNullable<SettingsPatch["jobs"]> = {
      ...(nextWait === jobs.waitTimeoutMs ? {} : { waitTimeoutMs: nextWait }),
      ...(nextMaxWait === jobs.maxWaitTimeoutMs ? {} : { maxWaitTimeoutMs: nextMaxWait }),
    };
    const patch: SettingsPatch = {
      ...(Object.keys(terminalPatch).length === 0 ? {} : { terminal: terminalPatch }),
      ...(Object.keys(jobsPatch).length === 0 ? {} : { jobs: jobsPatch }),
    };
    if (Object.keys(patch).length === 0) return;
    setSaveError(null);
    setPending(true);
    try {
      await save(patch);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  const invalid =
    nextScrollback === null ||
    nextResultBytes === null ||
    nextSendTimeout === null ||
    nextWait === null ||
    nextMaxWait === null ||
    orderProblem !== null;

  return (
    <div className={page.page}>
      <SettingsPageHeader title="Terminal & jobs" path={view.path} note={PAGE_NOTE} />
      <div className={page.form}>
        <div className={page.rows}>
          <NumberRow
            field="terminal.scrollbackLines"
            label="Scrollback lines"
            unit="lines"
            min={TERMINAL_SCROLLBACK_LINES_MIN}
            max={TERMINAL_SCROLLBACK_LINES_MAX}
            fallback={defaults.terminal.scrollbackLines}
            value={scrollback}
            onChange={setScrollback}
          />
          <NumberRow
            field="terminal.maxResultBytes"
            label="Terminal result cap"
            unit="bytes"
            min={TERMINAL_MAX_RESULT_BYTES_MIN}
            max={TERMINAL_MAX_RESULT_BYTES_MAX}
            fallback={defaults.terminal.maxResultBytes}
            value={resultBytes}
            onChange={setResultBytes}
          />
          <NumberRow
            field="terminal.sendTimeoutMs"
            label="Send timeout"
            unit="ms"
            min={TERMINAL_SEND_TIMEOUT_MS_MIN}
            max={TERMINAL_SEND_TIMEOUT_MS_MAX}
            fallback={defaults.terminal.sendTimeoutMs}
            value={sendTimeout}
            onChange={setSendTimeout}
          />
          <NumberRow
            field="jobs.waitTimeoutMs"
            label="Default job wait"
            hint="The default must not exceed the maximum wait."
            unit="ms"
            min={JOB_WAIT_TIMEOUT_MIN_MS}
            max={JOB_WAIT_TIMEOUT_MAX_MS}
            fallback={defaults.jobs.waitTimeoutMs}
            value={wait}
            onChange={setWait}
          />
          <NumberRow
            field="jobs.maxWaitTimeoutMs"
            label="Maximum job wait"
            unit="ms"
            min={JOB_WAIT_TIMEOUT_MIN_MS}
            max={JOB_WAIT_TIMEOUT_MAX_MS}
            fallback={defaults.jobs.maxWaitTimeoutMs}
            value={maxWait}
            onChange={setMaxWait}
          />
        </div>
        <SettingsSave
          onSave={() => void onSave()}
          pending={pending}
          disabled={invalid}
          error={orderProblem ?? saveError}
        />
      </div>
    </div>
  );
}
