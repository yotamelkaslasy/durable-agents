import { useState } from "react";
import {
  hostSettingsDefaults,
  PROGRESS_INTERVAL_MS_MAX,
  PROGRESS_INTERVAL_MS_MIN,
  type CacheRetention,
  type SettingsPatch,
} from "@durable-agents/contracts";
import {
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Switch,
} from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { parseIntegerInRange } from "../controls.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsOverrideRow } from "./settings-override-row.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const TOKEN_PROBLEM = "Use a whole number of tokens (0 or more).";
const DAYS_PROBLEM = "Use a whole number of days (0 or more).";
const INTERVAL_PROBLEM = `Use a whole number from ${grouped(PROGRESS_INTERVAL_MS_MIN)} to ${grouped(PROGRESS_INTERVAL_MS_MAX)}.`;
const PAGE_NOTE =
  "These two pace how often live progress is committed to the transcript. They change nothing the model sees; a large value makes a long run look quiet.";

function grouped(value: number): string {
  return value.toLocaleString("en-US").replaceAll(",", " ");
}

function intervalNumber(value: string): number | null {
  return parseIntegerInRange(value, PROGRESS_INTERVAL_MS_MIN, PROGRESS_INTERVAL_MS_MAX);
}

/** A whole safe non-negative integer, or null for anything else. */
function nonNegativeNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function tokenProblem(value: string): string | null {
  return nonNegativeNumber(value) === null ? TOKEN_PROBLEM : null;
}

function daysProblem(value: string): string | null {
  return nonNegativeNumber(value) === null ? DAYS_PROBLEM : null;
}

const CACHE_RETENTION_LABELS: Readonly<Record<CacheRetention, string>> = {
  none: "Disabled",
  short: "Short",
  long: "Long",
};

const CACHE_RETENTION_OPTIONS: readonly CacheRetention[] = ["none", "short", "long"];

function cacheRetentionProblem(value: CacheRetention | undefined): string | null {
  if (value !== undefined && value !== "none" && value !== "short" && value !== "long") {
    return "Use 'none', 'short', or 'long'.";
  }
  return null;
}

/**
 * Context: automatic compaction policy, the artifact retention window, the prompt
 * cache retention and the progress-commit cadence.
 *
 * The token figures are host knobs, not page derivations; the page only keeps
 * them as text so a partially typed number never becomes a silent value. Every
 * field is validated before Save, which means Save is blocked rather than the
 * host refusing an out-of-range write after the fact.
 */
export function ContextSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const [enabled, setEnabled] = useState(view.settings.compaction.enabled);
  const [reserve, setReserve] = useState(String(view.settings.compaction.reserveTokens));
  const [recent, setRecent] = useState(String(view.settings.compaction.keepRecentTokens));
  const [background, setBackground] = useState(String(view.settings.compaction.backgroundTokens));
  const [artifactDays, setArtifactDays] = useState(String(view.settings.retention.artifactDays));
  const [cacheRetention, setCacheRetention] = useState<CacheRetention>(
    view.settings.stream.cacheRetention,
  );
  const [partialInterval, setPartialInterval] = useState(
    String(view.settings.progress.partialIntervalMs),
  );
  const [outputInterval, setOutputInterval] = useState(
    String(view.settings.progress.outputIntervalMs),
  );
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const tokenErrors = [tokenProblem(reserve), tokenProblem(recent), tokenProblem(background)];
  const daysError = daysProblem(artifactDays);
  const cacheRetentionError = cacheRetentionProblem(cacheRetention);
  const defaults = hostSettingsDefaults(view.settings.general.defaultModel);
  const nextPartial = intervalNumber(partialInterval);
  const nextOutput = intervalNumber(outputInterval);
  const invalid =
    tokenErrors.some((error) => error !== null) ||
    daysError !== null ||
    cacheRetentionError !== null ||
    nextPartial === null ||
    nextOutput === null;

  async function onSave() {
    if (pending || invalid) return;
    setSaveError(null);
    const nextReserve = nonNegativeNumber(reserve);
    const nextRecent = nonNegativeNumber(recent);
    const nextBackground = nonNegativeNumber(background);
    const nextDays = nonNegativeNumber(artifactDays);
    if (
      nextReserve === null ||
      nextRecent === null ||
      nextBackground === null ||
      nextDays === null ||
      nextPartial === null ||
      nextOutput === null
    ) {
      return;
    }
    const compaction: {
      enabled?: boolean;
      reserveTokens?: number;
      keepRecentTokens?: number;
      backgroundTokens?: number;
    } = {};
    if (enabled !== view.settings.compaction.enabled) compaction.enabled = enabled;
    if (nextReserve !== view.settings.compaction.reserveTokens) {
      compaction.reserveTokens = nextReserve;
    }
    if (nextRecent !== view.settings.compaction.keepRecentTokens) {
      compaction.keepRecentTokens = nextRecent;
    }
    if (nextBackground !== view.settings.compaction.backgroundTokens) {
      compaction.backgroundTokens = nextBackground;
    }
    const retention: { artifactDays?: number } = {};
    if (nextDays !== view.settings.retention.artifactDays) retention.artifactDays = nextDays;
    const stream: { cacheRetention?: CacheRetention } = {};
    if (cacheRetention !== view.settings.stream.cacheRetention) {
      stream.cacheRetention = cacheRetention;
    }
    const progress: NonNullable<SettingsPatch["progress"]> = {
      ...(nextPartial === view.settings.progress.partialIntervalMs
        ? {}
        : { partialIntervalMs: nextPartial }),
      ...(nextOutput === view.settings.progress.outputIntervalMs
        ? {}
        : { outputIntervalMs: nextOutput }),
    };
    const patch: SettingsPatch = {
      ...(Object.keys(compaction).length === 0 ? {} : { compaction }),
      ...(retention.artifactDays === undefined ? {} : { retention }),
      ...(stream.cacheRetention === undefined ? {} : { stream }),
      ...(Object.keys(progress).length === 0 ? {} : { progress }),
    };
    if (Object.keys(patch).length === 0) return;
    setPending(true);
    try {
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
        title="Context"
        description="When the host compacts a conversation automatically, how long tool output stays on disk, and how long the model provider keeps the cached prompt prefix."
        path={view.path}
        note={PAGE_NOTE}
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            field="compaction.enabled"
            label="Automatic compaction"
            description="Compact automatically when the conversation approaches the model's context window."
          >
            <Switch
              checked={enabled}
              onCheckedChange={setEnabled}
              aria-label="Automatic compaction"
            />
          </SettingsRow>
          <SettingsRow
            field="compaction.reserveTokens"
            label="Reserve tokens"
            description="Room kept free for the answer instead of filling it with history."
            hint="The next compaction runs when the conversation would grow into this reserve."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Tokens</span>
              <Input
                aria-label="Reserve tokens"
                inputMode="numeric"
                value={reserve}
                aria-invalid={tokenProblem(reserve) !== null}
                onChange={(event) => setReserve(event.target.value)}
              />
              {tokenProblem(reserve) === null ? null : (
                <span className={page.fieldError}>{TOKEN_PROBLEM}</span>
              )}
            </label>
          </SettingsRow>
          <SettingsRow
            field="compaction.keepRecentTokens"
            label="Keep recent tokens"
            description="Approximate recent context kept verbatim across a compaction."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Tokens</span>
              <Input
                aria-label="Keep recent tokens"
                inputMode="numeric"
                value={recent}
                aria-invalid={tokenProblem(recent) !== null}
                onChange={(event) => setRecent(event.target.value)}
              />
              {tokenProblem(recent) === null ? null : (
                <span className={page.fieldError}>{TOKEN_PROBLEM}</span>
              )}
            </label>
          </SettingsRow>
          <SettingsRow
            field="compaction.backgroundTokens"
            label="Background tokens"
            description="Start compaction in the background this far below the blocking threshold."
            hint="0 keeps background compaction off."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Tokens</span>
              <Input
                aria-label="Background tokens"
                inputMode="numeric"
                value={background}
                aria-invalid={tokenProblem(background) !== null}
                onChange={(event) => setBackground(event.target.value)}
              />
              {tokenProblem(background) === null ? null : (
                <span className={page.fieldError}>{TOKEN_PROBLEM}</span>
              )}
            </label>
          </SettingsRow>
          <SettingsRow
            field="retention.artifactDays"
            label="Artifact retention"
            description="Days a tool artifact is kept before the host sweeps it."
            hint="The sweep runs on the next host start; 0 keeps artifacts forever."
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>Days</span>
              <Input
                aria-label="Artifact retention days"
                inputMode="numeric"
                value={artifactDays}
                aria-invalid={daysError !== null}
                onChange={(event) => setArtifactDays(event.target.value)}
              />
              {daysError === null ? null : <span className={page.fieldError}>{daysError}</span>}
            </label>
          </SettingsRow>
          <SettingsRow
            field="stream.cacheRetention"
            label="Prompt cache retention"
            description="How long the model provider keeps the cached prompt prefix. Longer retention helps cache hit when there are gaps between turns in a long conversation."
            hint="'short' is the provider default; 'long' extends it (e.g. one hour on Anthropic)."
          >
            <Select
              value={cacheRetention}
              onValueChange={(next) => {
                if (next === "none" || next === "short" || next === "long") {
                  setCacheRetention(next);
                }
              }}
            >
              <SelectTrigger aria-label="Prompt cache retention">
                {CACHE_RETENTION_LABELS[cacheRetention]}
              </SelectTrigger>
              <SelectContent>
                {CACHE_RETENTION_OPTIONS.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {CACHE_RETENTION_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {cacheRetentionError === null ? null : (
              <span className={page.fieldError}>{cacheRetentionError}</span>
            )}
          </SettingsRow>
          <SettingsOverrideRow
            field="progress.partialIntervalMs"
            label="Partial answer interval"
            hint="Applies to the next generation."
            overridden={nextPartial !== defaults.progress.partialIntervalMs}
            onReset={() => setPartialInterval(String(defaults.progress.partialIntervalMs))}
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>ms</span>
              <Input
                aria-label="Partial answer interval"
                inputMode="numeric"
                value={partialInterval}
                aria-invalid={nextPartial === null}
                onChange={(event) => setPartialInterval(event.target.value)}
              />
              {nextPartial === null ? (
                <span className={page.fieldError}>{INTERVAL_PROBLEM}</span>
              ) : null}
            </label>
          </SettingsOverrideRow>
          <SettingsOverrideRow
            field="progress.outputIntervalMs"
            label="Tool output interval"
            hint="Applies to the next generation."
            overridden={nextOutput !== defaults.progress.outputIntervalMs}
            onReset={() => setOutputInterval(String(defaults.progress.outputIntervalMs))}
          >
            <label className={page.field}>
              <span className={page.fieldLabel}>ms</span>
              <Input
                aria-label="Tool output interval"
                inputMode="numeric"
                value={outputInterval}
                aria-invalid={nextOutput === null}
                onChange={(event) => setOutputInterval(event.target.value)}
              />
              {nextOutput === null ? (
                <span className={page.fieldError}>{INTERVAL_PROBLEM}</span>
              ) : null}
            </label>
          </SettingsOverrideRow>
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
