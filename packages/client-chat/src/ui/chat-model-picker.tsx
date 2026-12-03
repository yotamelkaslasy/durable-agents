import { useMemo, useState } from "react";
import type { CatalogEntry, SessionModel } from "@durable-agents/contracts";
import {
  Button,
  IconChevronDownMedium,
  IconLoadingMedium,
  IconSortRegular,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@durable-agents/ui-primitives";

import { ChatOptionPopup, type ChatOptionPopupLabels } from "./chat-option-popup.tsx";
import { useChatOptionPopup, type ChatOptionPopupOption } from "./use-chat-option-popup.ts";
import styles from "./chat-model-picker.module.css";

const SORTS = ["name-asc", "name-desc"] as const;
type ModelSort = (typeof SORTS)[number];

const SORT_LABELS: Record<ModelSort, string> = {
  "name-asc": "Name A–Z",
  "name-desc": "Name Z–A",
};

const POPUP_LABELS: ChatOptionPopupLabels = {
  popup: "Model catalog",
  listbox: "Models",
  search: "Search models",
  searchPlaceholder: "Search models…",
  loading: "Loading catalog…",
  applying: "Applying…",
  empty: "No models",
  noResults: "No models match",
  retry: "Retry",
};

type ChatModelPickerProps = {
  model: SessionModel | null;
  models: readonly CatalogEntry[] | null;
  disabled?: boolean;
  /** May return a promise; the popup then stays open on `Applying…` until it settles. */
  onSelect: (modelId: string) => void | Promise<void>;
  onOpen?: () => void;
  onRetry?: () => void;
  error?: string | null;
  loading?: boolean;
  variant?: "compact";
};

function providerLabel(provider: string): string {
  if (provider === "openrouter") return "OpenRouter";
  if (provider === "mock") return "Mock";
  return provider;
}

function modelLabel(id: string, name: string | undefined): string {
  return name !== undefined && name.length > 0 ? name : id;
}

function sortModels(models: readonly CatalogEntry[], sort: ModelSort): CatalogEntry[] {
  const list = [...models];
  list.sort((left, right) => {
    const byName = left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
    return sort === "name-asc" ? byName : -byName;
  });
  return list;
}

export function ChatModelPicker({
  model,
  models,
  disabled = false,
  onSelect,
  onOpen,
  onRetry,
  error = null,
  loading = false,
  variant = "compact",
}: ChatModelPickerProps) {
  const [sort, setSort] = useState<ModelSort>("name-asc");
  const status =
    error !== null && models === null ? "failed" : models === null ? "pending" : "ready";
  const label = providerLabel(model?.provider ?? "");
  const currentLabel = model === null ? "" : modelLabel(model.modelId, model.name);
  const options = useMemo(() => {
    if (model === null || models === null) return [];
    return sortModels(models, sort).map((item): ChatOptionPopupOption => {
      const rowLabel = modelLabel(item.id, item.name);
      return {
        id: item.id,
        label: rowLabel,
        ...(rowLabel === item.id ? {} : { detail: item.id }),
        group: label,
        active: item.id === model.modelId,
      };
    });
  }, [label, model, models, sort]);

  const popup = useChatOptionPopup({
    options,
    status,
    error: status === "failed" ? "Could not load models" : null,
    onSelect: (option) => (option.id === model?.modelId ? undefined : onSelect(option.id)),
    ...(onRetry === undefined ? {} : { onRetry }),
  });
  const controller = {
    ...popup,
    setOpen(open: boolean) {
      popup.setOpen(open);
      if (open) onOpen?.();
    },
  };

  if (model === null) return null;

  const count = models?.length ?? 0;
  const noun = count === 1 ? "model" : "models";

  return (
    <div className={styles.modelPicker} data-picker-variant={variant}>
      <ChatOptionPopup
        controller={controller}
        labels={{
          ...POPUP_LABELS,
          searchPlaceholder: status === "pending" ? "Loading models…" : `Search ${count} models…`,
        }}
        trigger={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            aria-label={`Select model, current ${currentLabel}`}
            className={styles.modelMenuTrigger}
          >
            <span>{currentLabel}</span>
            <IconChevronDownMedium className={styles.chevronIcon} />
          </Button>
        }
        header={
          <span className={styles.sortControl}>
            <IconSortRegular className={styles.sortIcon} />
            <Select
              id="model-sort"
              name="model-sort"
              value={sort}
              onValueChange={(next) => {
                if (next === "name-asc" || next === "name-desc") setSort(next);
              }}
            >
              <SelectTrigger size="sm" className={styles.sortTrigger} aria-label="Sort models">
                {SORT_LABELS[sort]}
              </SelectTrigger>
              <SelectContent>
                {SORTS.map((option) => (
                  <SelectItem key={option} value={option}>
                    {SORT_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </span>
        }
        footer={
          models === null ? null : (
            <div className={styles.statusLine}>
              {count} {noun} · {label}
            </div>
          )
        }
      />
      {loading ? <IconLoadingMedium className={styles.loadingIcon} /> : null}
    </div>
  );
}
