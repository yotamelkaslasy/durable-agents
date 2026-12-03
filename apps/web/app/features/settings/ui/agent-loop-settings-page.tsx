import { useState } from "react";
import { hostSettingsDefaults, type ToolExecutionMode } from "@durable-agents/contracts";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const TOOL_EXECUTION_LABELS: Readonly<Record<ToolExecutionMode, string>> = {
  parallel: "Parallel",
  sequential: "Sequential",
};

const TOOL_EXECUTION_OPTIONS: readonly ToolExecutionMode[] = ["parallel", "sequential"];

/** The agent loop's one policy: how a step dispatches its tool calls. */
export function AgentLoopSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const [toolExecution, setToolExecution] = useState<ToolExecutionMode>(
    view.settings.agentLoop.toolExecution,
  );
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);
  const dirty = toolExecution !== view.settings.agentLoop.toolExecution;

  async function onSave() {
    if (pending || !dirty) return;
    setSaveError(null);
    setPending(true);
    try {
      await save({ agentLoop: { toolExecution } });
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  /** Write the default back as a normal patch, then reflect it locally. */
  async function resetLoop() {
    if (resetting || pending) return;
    setSaveError(null);
    setResetting(true);
    try {
      const next = defaults.agentLoop.toolExecution;
      await save({ agentLoop: { toolExecution: next } });
      setToolExecution(next);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not reset settings"));
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="Agent loop"
        description="How each step of the Agent's loop hands its tool calls to the host."
        path={view.path}
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsOverrideRow
            label="Tool execution"
            field="agentLoop.toolExecution"
            description="Parallel lets the step's read-only calls overlap; every other tool is exclusive, so a step containing one runs sequentially. Sequential always waits for each call before starting the next."
            overridden={view.settings.agentLoop.toolExecution !== defaults.agentLoop.toolExecution}
            onReset={() => void resetLoop()}
            resetPending={resetting}
          >
            <Select
              value={toolExecution}
              onValueChange={(next) => {
                if (next === "parallel" || next === "sequential") setToolExecution(next);
              }}
            >
              <SelectTrigger aria-label="Tool execution">
                {TOOL_EXECUTION_LABELS[toolExecution]}
              </SelectTrigger>
              <SelectContent>
                {TOOL_EXECUTION_OPTIONS.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {TOOL_EXECUTION_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsOverrideRow>
        </div>
        <SettingsSave
          onSave={() => void onSave()}
          pending={pending}
          disabled={!dirty}
          error={saveError}
        />
      </div>
    </div>
  );
}
