import { useId, useState } from "react";
import {
  hostSettingsDefaults,
  MEMORY_CAP_MAX,
  MEMORY_CAP_MIN,
  type SettingsPatch,
} from "@durable-agents/contracts";
import { Input, Switch } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { parseIntegerInRange } from "../controls.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

function grouped(value: number): string {
  return value.toLocaleString("en-US").replaceAll(",", " ");
}

const CAP_RANGE = `${grouped(MEMORY_CAP_MIN)}–${grouped(MEMORY_CAP_MAX)}`;
const CAP_HINT = `Characters; ${CAP_RANGE}.`;
const CAP_PROBLEM = `Use a whole number from ${grouped(MEMORY_CAP_MIN)} to ${grouped(MEMORY_CAP_MAX)}.`;

const PAGE_NOTE =
  "These values are read when the host wires the memory store, so the next host start changes the running value. Save writes the whole document.";

interface CapRowProps {
  readonly field: string;
  readonly label: string;
  readonly fallback: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** One store cap: the draft text, its range refusal, and a draft-writing reset. */
function CapRow({ field, label, fallback, value, onChange }: CapRowProps) {
  const errorId = useId();
  const parsed = parseIntegerInRange(value, MEMORY_CAP_MIN, MEMORY_CAP_MAX);
  const invalid = parsed === null;
  return (
    <SettingsOverrideRow
      field={field}
      label={label}
      hint={CAP_HINT}
      overridden={parsed !== fallback}
      onReset={() => onChange(String(fallback))}
    >
      <label className={page.field}>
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
            {CAP_PROBLEM}
          </span>
        ) : null}
      </label>
    </SettingsOverrideRow>
  );
}

/**
 * Memory: whether the host installs the `memory` tool, and the two store caps.
 *
 * The host reads all three when it wires the memory store, so a Save is persisted at
 * once and changes the running value at the next host start; the page note says so.
 */
export function MemorySettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const { memory } = view.settings;
  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);
  const [enabled, setEnabled] = useState(memory.enabled);
  const [agentNotes, setAgentNotes] = useState(String(memory.agentNotesCap));
  const [userProfile, setUserProfile] = useState(String(memory.userProfileCap));
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const nextAgentNotes = parseIntegerInRange(agentNotes, MEMORY_CAP_MIN, MEMORY_CAP_MAX);
  const nextUserProfile = parseIntegerInRange(userProfile, MEMORY_CAP_MIN, MEMORY_CAP_MAX);
  const invalid = nextAgentNotes === null || nextUserProfile === null;

  async function onSave() {
    if (pending || nextAgentNotes === null || nextUserProfile === null) return;
    const patch: NonNullable<SettingsPatch["memory"]> = {
      ...(enabled === memory.enabled ? {} : { enabled }),
      ...(nextAgentNotes === memory.agentNotesCap ? {} : { agentNotesCap: nextAgentNotes }),
      ...(nextUserProfile === memory.userProfileCap ? {} : { userProfileCap: nextUserProfile }),
    };
    if (Object.keys(patch).length === 0) return;
    setSaveError(null);
    setPending(true);
    try {
      await save({ memory: patch });
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader title="Memory" path={view.path} note={PAGE_NOTE} />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            field="memory.enabled"
            label="Memory tool"
            hint="Disabling installs no tool and leaves <dataDir>/memory/ files in place."
          >
            <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Memory tool" />
          </SettingsRow>
          <CapRow
            field="memory.agentNotesCap"
            label="Agent notes cap"
            fallback={defaults.memory.agentNotesCap}
            value={agentNotes}
            onChange={setAgentNotes}
          />
          <CapRow
            field="memory.userProfileCap"
            label="User profile cap"
            fallback={defaults.memory.userProfileCap}
            value={userProfile}
            onChange={setUserProfile}
          />
        </div>
        <SettingsSave
          onSave={() => void onSave()}
          pending={pending}
          disabled={invalid}
          error={saveError}
        />
      </div>
    </div>
  );
}
