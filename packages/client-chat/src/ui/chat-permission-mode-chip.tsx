import { useId, useState } from "react";
import type {
  PermissionPresetKey,
  PermissionSource,
  PermissionView,
} from "@durable-agents/contracts";
import {
  Button,
  IconCheckRegular,
  IconChevronDownMedium,
  IconLockRegular,
  IconShieldCheckRegular,
  IconShieldRegular,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@durable-agents/ui-primitives";

import styles from "./chat-permission-mode-chip.module.css";

/** The reference's provenance words, narrowed to the two sources this host records. */
const SOURCE_LABEL: Record<PermissionSource, string> = {
  default: "default",
  session: "session",
};

/**
 * The tone the reference gives each mode, transposed onto this host's presets: the
 * read-only rung is calm, the ask rung is the warning it is, and auto is the running
 * default. One rule paints the chip and the popover row that would produce it, so
 * the menu can never drift from the chip it mirrors (`chat-permission-mode-chip.module.css`).
 */
const PRESET_ICON: Record<PermissionPresetKey, typeof IconShieldRegular> = {
  "read-only": IconLockRegular,
  ask: IconShieldRegular,
  auto: IconShieldCheckRegular,
};

/** The reference's popup shell labels, narrowed to the states this host can reach. */
const POPUP_LABEL = "Permissions";
const PRESETS_LABEL = "Permission presets";

type ChatPermissionModeChipProps = {
  /**
   * `SessionView.permission`. Absent is old data: the chip renders nothing rather
   * than defaulting a mode the page does not know.
   */
  permission?: PermissionView | undefined;
  disabled?: boolean;
  /**
   * The host command. The caller sends `session.setPermission`; the chip stays open
   * with `Applying…` until the call settles, then closes. A refusal is the caller's
   * to report (the route sets the composer's error line), so a rejection here only
   * re-enables the picker.
   */
  onSelectPreset: (preset: PermissionPresetKey) => void | Promise<void>;
};

/**
 * The composer's permission chip: a small ghost trigger with the mode icon, the
 * host's preset name and a chevron; the popover lists `permission.presets` exactly
 * as the host wrote them. Ported from the reference's `chat-permission-mode-chip.tsx`
 * with this host's honest model:
 *
 * - There is no sandbox and no full-access acknowledgement dialog here, so the
 *   presets are the host's `read-only | ask | auto` and every label/description is
 *   rendered from the wire, never re-derived;
 * - there is no permission query, so there is no loading, empty or retry state: the
 *   only async state is the `Applying…` line while a command is in flight;
 * - the reference's filter field is not ported (the whole catalogue is three rows),
 *   and the popover is not a search surface.
 */
export function ChatPermissionModeChip({
  permission,
  disabled = false,
  onSelectPreset,
}: ChatPermissionModeChipProps) {
  const groupName = useId();
  const [open, setOpen] = useState(false);
  const [applying, setApplying] = useState(false);

  if (permission === undefined) return null;

  const preset = permission.presets.find((candidate) => candidate.key === permission.preset);
  const label = preset?.label ?? permission.preset;
  const provenance = permission.source === undefined ? undefined : SOURCE_LABEL[permission.source];
  const ModeIcon = PRESET_ICON[permission.preset];
  const ariaLabel =
    provenance === undefined
      ? `Permissions: ${label}. Change permissions`
      : `Permissions: ${label} (${provenance}). Change permissions`;

  const select = (next: PermissionPresetKey) => {
    if (applying) return;
    setApplying(true);
    void (async () => {
      try {
        await onSelectPreset(next);
      } catch {
        // The caller reports the refusal on the composer's error line; the picker
        // only has to become usable again.
      } finally {
        setApplying(false);
        setOpen(false);
      }
    })();
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // A command in flight owns the popover until it settles: no dismissal
        // path can leave the list half-written.
        if (!next && applying) return;
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || applying}
            data-permission-preset={permission.preset}
            {...(permission.source === undefined
              ? {}
              : { "data-permission-source": permission.source })}
            aria-label={ariaLabel}
            className={styles.chip}
          >
            <ModeIcon className={styles.icon} />
            <span className={styles.label}>{label}</span>
            <IconChevronDownMedium className={styles.chevron} aria-hidden />
          </Button>
        }
      />
      <PopoverContent
        side="top"
        align="start"
        sideOffset={4}
        aria-label={POPUP_LABEL}
        className={styles.card}
      >
        <div className={styles.header}>
          <span className={styles.title}>{POPUP_LABEL}</span>
          {provenance === undefined ? null : (
            <span className={styles.provenance}>Provenance: {provenance}</span>
          )}
        </div>
        <fieldset className={styles.presets} disabled={applying}>
          <legend className={styles.legend}>{PRESETS_LABEL}</legend>
          {permission.presets.map((candidate) => {
            const CandidateIcon = PRESET_ICON[candidate.key];
            const selected = candidate.key === permission.preset;
            return (
              <label
                key={candidate.key}
                className={styles.row}
                data-preset={candidate.key}
                {...(selected ? { "data-active": "" } : {})}
              >
                <input
                  type="radio"
                  name={groupName}
                  value={candidate.key}
                  checked={selected}
                  onChange={() => select(candidate.key)}
                  className={styles.radio}
                />
                <span className={styles.rowIcon}>
                  <CandidateIcon className={styles.icon} />
                </span>
                <span className={styles.rowBody}>
                  <span className={styles.rowLabel}>{candidate.label}</span>
                  <span className={styles.rowDescription}>{candidate.description}</span>
                </span>
                {selected ? (
                  <IconCheckRegular className={styles.check} size={14} aria-hidden />
                ) : null}
              </label>
            );
          })}
        </fieldset>
        {applying ? (
          <p role="status" className={styles.applying}>
            Applying…
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
