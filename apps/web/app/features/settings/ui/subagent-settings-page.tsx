import { useState } from "react";
import {
  SUBAGENT_MAX_ACTIVE_MAX,
  SUBAGENT_MAX_ACTIVE_MIN,
  SUBAGENT_MAX_DEPTH_MAX,
  SUBAGENT_MAX_DEPTH_MIN,
  type SettingsPatch,
} from "@durable-agents/contracts";
import { Input } from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const DEPTH_PROBLEM = `Use a whole number from ${SUBAGENT_MAX_DEPTH_MIN} to ${SUBAGENT_MAX_DEPTH_MAX}.`;
const ACTIVE_PROBLEM = `Use a whole number from ${SUBAGENT_MAX_ACTIVE_MIN} to ${SUBAGENT_MAX_ACTIVE_MAX}.`;

/** A whole non-negative number against the host's range, or null for anything else. */
function rangeProblem(
  value: string,
  minimum: number,
  maximum: number,
  problem: string,
): string | null {
  if (!/^\d+$/.test(value.trim())) return problem;
  const number = Number.parseInt(value.trim(), 10);
  return number >= minimum && number <= maximum ? null : problem;
}

/**
 * Subagents: the delegation policy the host applies to every subagent start.
 *
 * Ported from upstream's `settings.subagent` page (`ui-settings-subagent`): the
 * depth field keeps upstream's 0/1 meaning and the tool-override rule as its hint, and the
 * capacity field keeps upstream's explanation of what one tree may hold. The model-selection
 * section is deliberately not ported: a definition child may declare a model in its
 * `agent.md`, while a generic child inherits the parent's model. Both numbers are validated
 * before the wire: the host would refuse an out-of-range value anyway, and the page can
 * name the range the reader must meet without a round trip.
 */
export function SubagentSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const [depth, setDepth] = useState(String(view.settings.subagent.maxDepth));
  const [active, setActive] = useState(String(view.settings.subagent.maxActiveSubagents));
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const depthError = rangeProblem(
    depth,
    SUBAGENT_MAX_DEPTH_MIN,
    SUBAGENT_MAX_DEPTH_MAX,
    DEPTH_PROBLEM,
  );
  const activeError = rangeProblem(
    active,
    SUBAGENT_MAX_ACTIVE_MIN,
    SUBAGENT_MAX_ACTIVE_MAX,
    ACTIVE_PROBLEM,
  );
  const invalid = depthError !== null || activeError !== null;

  async function onSave() {
    if (pending || invalid) return;
    setSaveError(null);
    const nextDepth = Number.parseInt(depth.trim(), 10);
    const nextActive = Number.parseInt(active.trim(), 10);
    const subagent: { maxDepth?: number; maxActiveSubagents?: number } = {};
    if (nextDepth !== view.settings.subagent.maxDepth) subagent.maxDepth = nextDepth;
    if (nextActive !== view.settings.subagent.maxActiveSubagents) {
      subagent.maxActiveSubagents = nextActive;
    }
    if (subagent.maxDepth === undefined && subagent.maxActiveSubagents === undefined) return;
    setPending(true);
    try {
      const patch: SettingsPatch = { subagent };
      await save(patch);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="Subagents"
        description="Set how deep and how wide delegation through the subagent tools may go."
        path={view.path}
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            label="Maximum recursion depth"
            field="subagent.maxDepth"
            description="Limits how many levels of Subagents an Agent can create."
            hint="0 disables Subagents; 1 lets only the main Agent create Subagents. A tool's own maximum recursion depth takes precedence."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Levels</span>
              <Input
                aria-label="Maximum recursion depth"
                inputMode="numeric"
                value={depth}
                aria-invalid={depthError !== null}
                onChange={(event) => {
                  setDepth(event.target.value);
                }}
              />
              {depthError === null ? null : <span className={page.fieldError}>{depthError}</span>}
            </label>
          </SettingsRow>
          <SettingsRow
            label="Subagent parallelism limit"
            field="subagent.maxActiveSubagents"
            description="Total live Subagents under the same main Agent, across all recursion levels. The main Agent is excluded."
            hint="New start requests are rejected when the limit is reached."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Live Subagents</span>
              <Input
                aria-label="Subagent parallelism limit"
                inputMode="numeric"
                value={active}
                aria-invalid={activeError !== null}
                onChange={(event) => {
                  setActive(event.target.value);
                }}
              />
              {activeError === null ? null : <span className={page.fieldError}>{activeError}</span>}
            </label>
          </SettingsRow>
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
