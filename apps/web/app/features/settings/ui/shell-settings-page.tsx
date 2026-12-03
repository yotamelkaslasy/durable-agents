import { useState } from "react";
import {
  hostSettingsDefaults,
  SHELL_MAX_OUTPUT_BYTES_MAX,
  SHELL_MAX_OUTPUT_BYTES_MIN,
  SHELL_MAX_TIMEOUT_SECONDS_MAX,
  SHELL_MAX_TIMEOUT_SECONDS_MIN,
  SHELL_TIMEOUT_SECONDS_MAX,
  SHELL_TIMEOUT_SECONDS_MIN,
  type SettingsPatch,
} from "@durable-agents/contracts";
import { Input } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const TIMEOUT_PROBLEM = `Use a whole number from ${SHELL_TIMEOUT_SECONDS_MIN} to ${SHELL_TIMEOUT_SECONDS_MAX}, or leave it blank.`;
const CAP_PROBLEM = `Use a whole number from ${SHELL_MAX_TIMEOUT_SECONDS_MIN} to ${SHELL_MAX_TIMEOUT_SECONDS_MAX}.`;
const OUTPUT_PROBLEM = `Use a whole number from ${SHELL_MAX_OUTPUT_BYTES_MIN} to ${SHELL_MAX_OUTPUT_BYTES_MAX}.`;

/** A whole non-negative number, or null for anything else (including blank and signs). */
function wholeNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "" || !/^\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
}

function timeoutProblem(value: string): string | null {
  if (value.trim() === "") return null;
  const timeout = wholeNumber(value);
  return timeout !== null &&
    timeout >= SHELL_TIMEOUT_SECONDS_MIN &&
    timeout <= SHELL_TIMEOUT_SECONDS_MAX
    ? null
    : TIMEOUT_PROBLEM;
}

function capProblem(value: string): string | null {
  const cap = wholeNumber(value);
  return cap !== null &&
    cap >= SHELL_MAX_TIMEOUT_SECONDS_MIN &&
    cap <= SHELL_MAX_TIMEOUT_SECONDS_MAX
    ? null
    : CAP_PROBLEM;
}

function outputProblem(value: string): string | null {
  const bytes = wholeNumber(value);
  return bytes !== null &&
    bytes >= SHELL_MAX_OUTPUT_BYTES_MIN &&
    bytes <= SHELL_MAX_OUTPUT_BYTES_MAX
    ? null
    : OUTPUT_PROBLEM;
}

/**
 * Shell: the executor limits the host applies to `bash` and `powershell`.
 *
 * The timeout is optional on purpose — blank means the tool passes no `timeout`
 * argument, so the host applies no default. The cap bounds that default and any
 * model-supplied timeout. All three numbers are validated before the wire: an
 * out-of-range value would be refused by the host anyway, and the page can name
 * the range the reader must meet without a round trip.
 */
export function ShellSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const [timeout, setTimeoutValue] = useState(
    view.settings.shell.timeoutSeconds === null ? "" : String(view.settings.shell.timeoutSeconds),
  );
  const [cap, setCap] = useState(String(view.settings.shell.maxTimeoutSeconds));
  const [output, setOutput] = useState(String(view.settings.shell.maxOutputBytes));
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);

  const timeoutError = timeoutProblem(timeout);
  const capError = capProblem(cap);
  const outputError = outputProblem(output);
  const invalid = timeoutError !== null || capError !== null || outputError !== null;

  const nextTimeout = timeout.trim() === "" ? null : wholeNumber(timeout);
  const nextCap = wholeNumber(cap);
  const nextOutput = wholeNumber(output);
  const dirty =
    nextTimeout !== view.settings.shell.timeoutSeconds ||
    nextCap !== view.settings.shell.maxTimeoutSeconds ||
    nextOutput !== view.settings.shell.maxOutputBytes;

  async function onSave() {
    if (pending || invalid || !dirty) return;
    setSaveError(null);
    if (nextCap === null || nextOutput === null) return;
    const shell: {
      timeoutSeconds?: number | null;
      maxTimeoutSeconds?: number;
      maxOutputBytes?: number;
    } = {};
    if (nextTimeout !== view.settings.shell.timeoutSeconds) shell.timeoutSeconds = nextTimeout;
    if (nextCap !== view.settings.shell.maxTimeoutSeconds) shell.maxTimeoutSeconds = nextCap;
    if (nextOutput !== view.settings.shell.maxOutputBytes) shell.maxOutputBytes = nextOutput;
    setPending(true);
    try {
      const patch: SettingsPatch = { shell };
      await save(patch);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  /** Write one field's default back as a normal patch, then reflect it locally. */
  async function resetShell(patch: NonNullable<SettingsPatch["shell"]>, after: () => void) {
    if (resetting || pending) return;
    setSaveError(null);
    setResetting(true);
    try {
      await save({ shell: patch });
      after();
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not reset settings"));
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="Shell"
        description="The limits the host applies to every shell command it runs for a session."
        path={view.path}
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsOverrideRow
            label="Command timeout"
            field="shell.timeoutSeconds"
            description="Seconds a command may run when the model passes no explicit timeout."
            hint="Blank means no default: the tool runs until it finishes or the model's own timeout applies."
            overridden={view.settings.shell.timeoutSeconds !== defaults.shell.timeoutSeconds}
            onReset={() =>
              void resetShell({ timeoutSeconds: defaults.shell.timeoutSeconds }, () =>
                setTimeoutValue(String(defaults.shell.timeoutSeconds)),
              )
            }
            resetPending={resetting}
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Seconds</span>
              <Input
                aria-label="Command timeout in seconds"
                inputMode="numeric"
                value={timeout}
                aria-invalid={timeoutError !== null}
                onChange={(event) => setTimeoutValue(event.target.value)}
              />
              {timeoutError === null ? null : (
                <span className={page.fieldError}>{timeoutError}</span>
              )}
            </label>
          </SettingsOverrideRow>
          <SettingsOverrideRow
            label="Output cap"
            field="shell.maxOutputBytes"
            description="Bytes of a command's output the tool keeps before it truncates to the tail."
            hint="The 24KB tool-result boundary still applies to every command's output."
            overridden={view.settings.shell.maxOutputBytes !== defaults.shell.maxOutputBytes}
            onReset={() =>
              void resetShell({ maxOutputBytes: defaults.shell.maxOutputBytes }, () =>
                setOutput(String(defaults.shell.maxOutputBytes)),
              )
            }
            resetPending={resetting}
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Bytes</span>
              <Input
                aria-label="Output cap in bytes"
                inputMode="numeric"
                value={output}
                aria-invalid={outputError !== null}
                onChange={(event) => setOutput(event.target.value)}
              />
              {outputError === null ? null : <span className={page.fieldError}>{outputError}</span>}
            </label>
          </SettingsOverrideRow>
          <SettingsOverrideRow
            label="Timeout cap"
            field="shell.maxTimeoutSeconds"
            description="The longest a command may run, even when the model asks for longer."
            hint="Also caps the default timeout above."
            overridden={view.settings.shell.maxTimeoutSeconds !== defaults.shell.maxTimeoutSeconds}
            onReset={() =>
              void resetShell({ maxTimeoutSeconds: defaults.shell.maxTimeoutSeconds }, () =>
                setCap(String(defaults.shell.maxTimeoutSeconds)),
              )
            }
            resetPending={resetting}
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Seconds</span>
              <Input
                aria-label="Timeout cap in seconds"
                inputMode="numeric"
                value={cap}
                aria-invalid={capError !== null}
                onChange={(event) => setCap(event.target.value)}
              />
              {capError === null ? null : <span className={page.fieldError}>{capError}</span>}
            </label>
          </SettingsOverrideRow>
        </div>
        <SettingsSave
          onSave={() => void onSave()}
          pending={pending}
          disabled={invalid || !dirty}
          error={saveError}
        />
      </div>
    </div>
  );
}
