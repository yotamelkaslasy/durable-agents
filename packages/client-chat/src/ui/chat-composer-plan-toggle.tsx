import { Button, IconChecklistRegular, IconCloseCircleMedium } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import styles from "./chat-composer.module.css";

type ChatComposerPlanToggleProps = {
  /**
   * `SessionView.planMode.enabled`. Absent host data reads as off, so a caller passes
   * `false` when the host wrote no plan-mode document.
   */
  enabled: boolean;
  /** A live run or an unusable seat; the reference disables the controls with the run. */
  disabled?: boolean;
  /**
   * The host command `session.setPlanMode({ enabled: false })`. The chip never flips a
   * local copy: the next host frame is what moves it, and a refusal is the caller's to
   * report.
   */
  onTurnOff: () => void | Promise<void>;
};

/**
 * The composer's Plan chip, ported from the reference's `PlanToggle`
 * (`chat-composer-controls.tsx:118-145`) and its sheet
 * (`chat-composer-controls.module.css` `.planChip`/`.planGlyph`).
 *
 * This seat is the OFF switch only: while plan mode is off it renders nothing, because
 * the way in is the typed `/plan on` command (`composer/plan-command.ts`, dispatched by
 * the route). The fact is the host's `SessionView.planMode` — never a client flag — so
 * the chip exists exactly while the host says the mode is on.
 */
export function ChatComposerPlanToggle({
  enabled,
  disabled = false,
  onTurnOff,
}: ChatComposerPlanToggleProps) {
  if (!enabled) return null;

  return (
    <Button
      type="button"
      variant="default"
      size="sm"
      disabled={disabled}
      aria-pressed
      aria-label="Turn plan mode off"
      data-plan-mode=""
      className={cn(styles.controlButton, styles.planChip)}
      onClick={() => void onTurnOff()}
    >
      {/* The rest glyph says what is on; the hover/focus glyph says what the click does. */}
      <span className={styles.planGlyph}>
        <IconChecklistRegular className={cn(styles.controlIcon, styles.planGlyphRest)} />
        <IconCloseCircleMedium className={cn(styles.controlIcon, styles.planGlyphHover)} />
      </span>
      <span className={styles.controlLabel}>Plan · writes held</span>
    </Button>
  );
}
