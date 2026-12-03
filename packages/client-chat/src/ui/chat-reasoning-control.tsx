import type { ThinkingLevel } from "@durable-agents/contracts";
import {
  IconThinkRegular,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@durable-agents/ui-primitives";

import styles from "./chat-reasoning-control.module.css";

/** Source `REASONING_EFFORT_LABELS`, plus first-letter capitalization for `off` and `max`. */
const LEVEL_LABELS: Record<ThinkingLevel, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

type ChatReasoningControlProps = {
  level: ThinkingLevel;
  levels: readonly ThinkingLevel[];
  disabled?: boolean;
  onSelect: (level: ThinkingLevel) => void;
};

function showsReasoningControl(levels: readonly ThinkingLevel[]): boolean {
  return levels.some((level) => level !== "off");
}

export function ChatReasoningControl({
  level,
  levels,
  disabled = false,
  onSelect,
}: ChatReasoningControlProps) {
  if (!showsReasoningControl(levels)) return null;
  const currentLabel = LEVEL_LABELS[level];

  return (
    <Select
      value={level}
      onValueChange={(next) => {
        if (next === null || !levels.includes(next)) return;
        onSelect(next);
      }}
      disabled={disabled}
    >
      <SelectTrigger
        size="sm"
        className={styles.trigger}
        aria-label={`Reasoning effort, current ${currentLabel}`}
      >
        <IconThinkRegular className={styles.icon} />
        <span>{currentLabel}</span>
      </SelectTrigger>
      <SelectContent>
        {levels.map((option) => (
          <SelectItem key={option} value={option}>
            {LEVEL_LABELS[option]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
