import { useCallback, useEffect, useState } from "react";
import type {
  CatalogEntry,
  PermissionPresetKey,
  SessionModel,
  SettingsPatch,
  StoreUsageView,
} from "@durable-agents/contracts";
import {
  asPerformanceUsage,
  ChatModelPicker,
  PERFORMANCE_USAGE_LABELS,
  PERFORMANCE_USAGE_MODES,
  useWorkDetailsPreferences,
  useWorkDetailsStore,
  type WorkDetailsPreferences,
} from "@durable-agents/client-chat";
import {
  asCollapseTiming,
  asFoldedReplies,
  asWorkDetailsMode,
  COLLAPSE_TIMING_LABELS,
  COLLAPSE_TIMINGS,
  FOLDED_REPLIES,
  FOLDED_REPLIES_LABELS,
  WORK_DETAILS_DESCRIPTIONS,
  WORK_DETAILS_LABELS,
  WORK_DETAILS_MODES,
} from "@durable-agents/client-transcript";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Switch,
} from "@durable-agents/ui-primitives";

import { useClient } from "../../../client.tsx";
import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const MODELS_FAILED = "Could not load models";

/**
 * The store-wide totals line. A prefix `~` marks a catalog estimate (the same
 * unknown-price rule the per-session pill uses); no recorded rows states that rather
 * than a fabricated zero.
 */
function usageLine(usage: StoreUsageView): string {
  if (usage.models.length === 0) return "No recorded usage yet.";
  const tokens = usage.total.input + usage.total.output;
  const cost = usage.total.costFromProvider
    ? `$${usage.total.cost.toFixed(2)}`
    : `~$${usage.total.cost.toFixed(2)}`;
  const models = usage.models.length === 1 ? "1 model" : `${usage.models.length} models`;
  return `${cost} · ${new Intl.NumberFormat("en-US").format(tokens)} tokens over ${models}`;
}

/**
 * The catalog carries no provider column, so the model id's own namespace is the
 * one provider fact the page has. An id without a namespace keeps the empty
 * provider; the picker then groups every row under an empty label rather than
 * inventing a provider.
 */
function providerOf(modelId: string): string {
  const slash = modelId.indexOf("/");
  return slash <= 0 ? "" : modelId.slice(0, slash);
}

/** The current default model as the picker's `SessionModel`, from the catalog when it lists it. */
function sessionModelFor(modelId: string, models: readonly CatalogEntry[] | null): SessionModel {
  const entry = models?.find((item) => item.id === modelId);
  return {
    provider: providerOf(modelId),
    modelId,
    name: entry?.name ?? modelId,
    contextWindow: entry?.contextWindow ?? 0,
  };
}

/**
 * General: the two defaults a new session starts from, the browser's own
 * work-details preferences, and the running host's release facts.
 *
 * The host values are staged until Save. Save writes general only when it changed,
 * then applies the staged work-details preferences only when they changed; a
 * refused host write keeps every draft on the page and applies nothing to the
 * browser store.
 */
export function GeneralSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const { loadModels } = useClient();
  const currentPreferences = useWorkDetailsPreferences();
  const setWorkDetailsMode = useWorkDetailsStore((state) => state.setMode);
  const setCollapseTiming = useWorkDetailsStore((state) => state.setCollapseTiming);
  const setFoldedReplies = useWorkDetailsStore((state) => state.setFoldedReplies);
  const setPerformanceUsage = useWorkDetailsStore((state) => state.setPerformanceUsage);

  const [defaultModel, setDefaultModel] = useState(view.settings.general.defaultModel);
  const [defaultPermission, setDefaultPermission] = useState<PermissionPresetKey>(
    view.settings.general.defaultPermission,
  );
  const [providerTitles, setProviderTitles] = useState(view.settings.general.providerTitles);
  /** Null follows the browser store, so hydration never overwrites a staged pick. */
  const [preferencesDraft, setPreferencesDraft] = useState<WorkDetailsPreferences | null>(null);
  const [models, setModels] = useState<readonly CatalogEntry[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // The retry path: an event handler, so its pending line can move immediately.
  const refreshModels = useCallback(async () => {
    setModelsError(null);
    try {
      const listed = await loadModels();
      if (listed === null) {
        setModelsError(MODELS_FAILED);
        return;
      }
      setModels(listed);
    } catch {
      setModelsError(MODELS_FAILED);
    }
  }, [loadModels]);

  // The first read. It settles state only after the await, so the effect never
  // triggers a synchronous render; while it is open, `models === null` is the
  // picker's own pending state.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const listed = await loadModels();
        if (cancelled) return;
        if (listed === null) {
          setModelsError(MODELS_FAILED);
          return;
        }
        setModels(listed);
      } catch {
        if (!cancelled) setModelsError(MODELS_FAILED);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadModels]);

  const preferences = preferencesDraft ?? currentPreferences;
  const currentModel = sessionModelFor(defaultModel, models);
  const permissionLabel =
    view.permissionPresets.find((preset) => preset.key === defaultPermission)?.label ??
    defaultPermission;

  /** Stage one preference; the other two keep following the store until Save. */
  function stagePreferences(patch: Partial<WorkDetailsPreferences>) {
    setPreferencesDraft({ ...preferences, ...patch });
  }

  async function onSave() {
    if (pending) return;
    setSaveError(null);
    setPending(true);
    try {
      const general: {
        defaultModel?: string;
        defaultPermission?: PermissionPresetKey;
        providerTitles?: boolean;
      } = {};
      if (defaultModel !== view.settings.general.defaultModel) general.defaultModel = defaultModel;
      if (defaultPermission !== view.settings.general.defaultPermission) {
        general.defaultPermission = defaultPermission;
      }
      if (providerTitles !== view.settings.general.providerTitles) {
        general.providerTitles = providerTitles;
      }
      if (Object.keys(general).length > 0) {
        const patch: SettingsPatch = { general };
        await save(patch);
      }
      if (preferencesDraft !== null) {
        if (preferencesDraft.mode !== currentPreferences.mode) {
          setWorkDetailsMode(preferencesDraft.mode);
        }
        if (preferencesDraft.collapseTiming !== currentPreferences.collapseTiming) {
          setCollapseTiming(preferencesDraft.collapseTiming);
        }
        if (preferencesDraft.foldedReplies !== currentPreferences.foldedReplies) {
          setFoldedReplies(preferencesDraft.foldedReplies);
        }
        if (preferencesDraft.performanceUsage !== currentPreferences.performanceUsage) {
          setPerformanceUsage(preferencesDraft.performanceUsage);
        }
        setPreferencesDraft(null);
      }
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="General"
        description="Defaults for new sessions, and how much detail this browser's transcripts show."
        path={view.path}
      />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            label="Default model"
            description="New sessions start on this model."
            field="general.defaultModel"
          >
            <ChatModelPicker
              model={currentModel}
              models={models}
              onSelect={(modelId) => setDefaultModel(modelId)}
              onRetry={() => void refreshModels()}
              error={modelsError}
            />
          </SettingsRow>
          <SettingsRow
            label="Default permission"
            description="The permission a session with no stored choice starts from."
            field="general.defaultPermission"
          >
            <Select
              value={defaultPermission}
              onValueChange={(next) => {
                const preset = view.permissionPresets.find((candidate) => candidate.key === next);
                if (preset !== undefined) setDefaultPermission(preset.key);
              }}
            >
              <SelectTrigger aria-label="Default permission">{permissionLabel}</SelectTrigger>
              <SelectContent>
                {view.permissionPresets.map((preset) => (
                  <SelectItem key={preset.key} value={preset.key}>
                    {preset.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow
            label="Provider session titles"
            description="When off, a new session is named from its first prompt. When on, one small model request per fresh session names it; the first-prompt title stands until that answer arrives."
            field="general.providerTitles"
          >
            <Switch
              checked={providerTitles}
              onCheckedChange={setProviderTitles}
              aria-label="Provider session titles"
            />
          </SettingsRow>
          <SettingsRow
            label="Store usage"
            description="Every session's recorded spend and tokens, by model. A ~ marks a catalog estimate rather than provider-billed spend."
          >
            <p className={page.usage}>{usageLine(view.usage)}</p>
          </SettingsRow>
          <SettingsRow
            label="Work details"
            description={WORK_DETAILS_DESCRIPTIONS[preferences.mode]}
          >
            <Select
              value={preferences.mode}
              onValueChange={(next) => {
                const mode = asWorkDetailsMode(next);
                if (mode !== null) stagePreferences({ mode });
              }}
            >
              <SelectTrigger aria-label="Work details">
                {WORK_DETAILS_LABELS[preferences.mode]}
              </SelectTrigger>
              <SelectContent>
                {WORK_DETAILS_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {WORK_DETAILS_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          <SettingsRow
            label="When to collapse work details"
            description="Choose when to automatically collapse work details."
          >
            <Select
              value={preferences.collapseTiming}
              onValueChange={(next) => {
                const timing = asCollapseTiming(next);
                if (timing !== null) stagePreferences({ collapseTiming: timing });
              }}
            >
              <SelectTrigger aria-label="When to collapse work details">
                {COLLAPSE_TIMING_LABELS[preferences.collapseTiming]}
              </SelectTrigger>
              <SelectContent>
                {COLLAPSE_TIMINGS.map((timing) => (
                  <SelectItem key={timing} value={timing}>
                    {COLLAPSE_TIMING_LABELS[timing]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          {/* Verbose never folds a Turn, so this choice cannot apply; Upstream hides the row too. */}
          {preferences.mode === "verbose" ? null : (
            <SettingsRow
              label="Replies after collapse"
              description="Choose which assistant replies stay visible when work details collapse."
            >
              <Select
                value={preferences.foldedReplies}
                onValueChange={(next) => {
                  const replies = asFoldedReplies(next);
                  if (replies !== null) stagePreferences({ foldedReplies: replies });
                }}
              >
                <SelectTrigger aria-label="Replies after collapse">
                  {FOLDED_REPLIES_LABELS[preferences.foldedReplies]}
                </SelectTrigger>
                <SelectContent>
                  {FOLDED_REPLIES.map((replies) => (
                    <SelectItem key={replies} value={replies}>
                      {FOLDED_REPLIES_LABELS[replies]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingsRow>
          )}
          <SettingsRow
            label="Performance & usage"
            description="Choose how much performance and usage information to show"
          >
            <Select
              value={preferences.performanceUsage}
              onValueChange={(next) => {
                const mode = asPerformanceUsage(next);
                if (mode !== null) stagePreferences({ performanceUsage: mode });
              }}
            >
              <SelectTrigger aria-label="Performance & usage">
                {PERFORMANCE_USAGE_LABELS[preferences.performanceUsage]}
              </SelectTrigger>
              <SelectContent>
                {PERFORMANCE_USAGE_MODES.map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {PERFORMANCE_USAGE_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </div>
        <SettingsSave onSave={() => void onSave()} pending={pending} error={saveError} />
      </div>
      <footer className={page.footer}>
        <p className={page.footerLine}>Version {view.app.version}</p>
        {view.app.commit === null ? null : (
          <p className={page.footerLine}>Commit {view.app.commit}</p>
        )}
      </footer>
    </div>
  );
}
