import type { KeyboardEvent } from "react";
import type { JobOutputView, JobView } from "@durable-agents/contracts";
import {
  IconChevronDownRegular,
  IconLayersRegular,
  MenuSurface,
  Popover,
  PopoverPopup,
  PopoverPortal,
  PopoverPositioner,
  PopoverTrigger,
  StateDot,
} from "@durable-agents/ui-primitives";

import { useClient } from "../../../client.tsx";
import { cn } from "../../../lib/cn.ts";
import { ChatJobRow } from "./chat-job-row.tsx";
import styles from "./chat-jobs-popover.module.css";
import {
  FOCUSABLE,
  LIST_LABEL,
  SECTION_CLEAR,
  SECTION_LIVE,
  settledSectionLabel,
} from "./job-list-model.ts";
import { useJobsListState } from "./use-jobs-list-state.ts";

/**
 * The session header's jobs popover — upstream's `JobListAction` ported onto this host's
 * plain-data roster.
 *
 * Upstream's action reads a client jobs store, mounts a per-session watch stream and starts an
 * observation stream per expanded row (`packages/client/ui-jobs/src/client/JobListAction.tsx:337-399`
 * This page has none of those seams: `SessionView.jobs` already arrives over
 * the Chord `watch` frames, and the host's `session.jobOutput` is a non-consuming coordinate
 * read. So the component owns no query, no poll and no live feed: the roster is a prop, a stop is
 * `onStopJob`, and an expansion is one `onReadJobOutput` call anchored at `output.earliest`.
 *
 * Ported slots and measurements (all citations are `JobListAction.tsx` unless a sheet is named):
 * the trigger and its upstream count copy (`:518-570`); the portalled `MenuSurface` card (500px,
 * max-width 560px, max-height 480px, `JobListAction.module.css:37-65`); the live row card and the
 * settled row (`:215-275`, sheet `:126-331`); the two-line live body (`:219-233`); the two-press
 * 3s stop (`:64,408-447`); the Running / collapsible Finished n + Clear sections (`:541-565`); the
 * retained-output panel (`:299-320`, sheet `:342-368`); and the 1s display clock that runs only
 * while the open list holds a live row (`:376-382`). Every status word, section label and count
 * is upstream's English `job` dictionary (`locales.ts:51-92`), hardcoded because this app has no i18n
 * layer.
 *
 * The row disclosure is upstream's `isObservable` gate ported whole (`:74-80`): a live row always
 * offers it, and a settled row offers it only while the ring still retains bytes
 * (`job.output.total > 0`). The panel reads once per expansion from the ring's oldest retained
 * byte (`job.output.earliest`, the fresh-anchor coordinate upstream starts a fresh observation at)
 * and states upstream's gap notice (`output.gap`) when the read reports a lost head.
 *
 * Named deviations (upstream behaviour this host cannot or must not reproduce):
 * - The panel reads once per expansion and drops its content when it collapses or the popover
 *   closes. Upstream observes a live stream while the row is expanded (`:78-80,384-393`); this host's
 *   read is a one-shot snapshot and the wire has no observation seam. Closing also forgets the
 *   expanded row, so reopening never shows a panel that was not expanded in the open list.
 * - A settled row with no recorded `finishedAt` draws no duration. Upstream falls back to
 *   `startedAt` (`:205`), which would state a fabricated 0s; the host records no finish, so the
 *   row makes no duration claim.
 * - The kind badge shows the registry's own kind (the starting tool's name: `bash` or
 *   `powershell`), and the origin is never displayed: neither is a roster fact upstream's row shows,
 *   and origin names host retention policy.
 * - A rejected stop promise shows the "Stop failed" hint. Upstream's `killJob` is a boolean answer and
 *   its call has no rejection branch (`:437-446`); this page's path can reject, so the rejection is
 *   treated as the same false answer.
 * - The local primitives carry no filled stop glyph, so the 20px stop square uses
 *   `IconStopMedium`.
 * - The disclosure's accessible copy stays upstream's "Show live output" wording even though the read
 *   behind it is a retained snapshot; the copy is ported verbatim, and the panel states nothing
 *   live it cannot see.
 * - Placement uses the local `Popover`/base-ui positioner instead of upstream's `useAnchoredPosition`
 *   (`:367-370`): side bottom, align start, 5px gap, 12px viewport margin. The card measurements
 *   above are upstream's own.
 * - Sheet measures snap to the local `--da-space-*` rungs: upstream's 3px trigger gap becomes 2px and
 *   its 5px count margin/kind padding becomes 4px (the sheet's 7px row inline padding likewise
 *   6px). The card's 500px width/caps, 20px control boxes, 288px output window and the 10/11/12px
 *   type scale are upstream's.
 * - The output panel draws no terminal command head. This host labels a job with the model-written
 *   description (`packages/host-jobs/src/tracking.ts:labelFor`), while upstream labels it with the
 *   command, so upstream's head would repeat the row title and its Copy would copy the description. The
 *   panel states the roster's own facts instead (id, start, exit code, bytes, promotion, spill file)
 *   and copies the retained output; its inset and 288px window stay upstream's. A refused write never
 *   claims Copied.
 */

export type ChatJobsPopoverProps = {
  /**
   * The session's background jobs, oldest first (`SessionView.jobs`): the live registry's
   * background/promoted rows overlaid with the settled durable facts a restarted host
   * projects from the session log. Absent and an empty list both draw nothing: the control
   * never states work the session never had.
   */
  readonly jobs: readonly JobView[] | undefined;
  /**
   * Stops one job. Resolves `true` when the host admitted the request (requested or
   * already-finished); the row itself converges through the watch frames.
   */
  readonly onStopJob: (jobId: string) => Promise<boolean>;
  /**
   * Reads one job's retained output for an expanded row from an absolute byte offset (the
   * ring's oldest retained byte, the reference's fresh-anchor coordinate). The host call is
   * its non-consuming coordinate read, so the read never moves the cursor the model's
   * `job_output` consumes; one read happens per expansion and the result is a snapshot,
   * never a live feed.
   */
  readonly onReadJobOutput: (jobId: string, from?: number) => Promise<JobOutputView>;
  readonly className?: string | undefined;
};

/**
 * The session header's background-jobs control: a count trigger and its portalled list.
 * The Layers glyph names the seat while nothing is live; the shared ongoing ring replaces
 * it only while the roster still has running or stopping work.
 * @param props - the session's roster, the page's stop and read paths, and the trigger's class.
 * @returns the trigger and its popover, or null when no visible row exists.
 */
export function ChatJobsPopover({
  jobs,
  onStopJob,
  onReadJobOutput,
  className,
}: ChatJobsPopoverProps) {
  const runtimeAvailable = useClient().runtimeReady !== false;
  const {
    open,
    now,
    settledExpanded,
    expanded,
    output,
    copiedKey,
    killPhase,
    liveRows,
    settledRows,
    visibleCount,
    triggerRef,
    menuRef,
    handleOpenChange,
    toggleSettled,
    toggleOutput,
    copyJobOutput,
    pressKill,
    clearSettled,
  } = useJobsListState({ jobs, onStopJob, onReadJobOutput });

  // The portalled list sits at the end of the document, so Tab is bridged to keep the in-place
  // order: the trigger leads into the list, and leaving either end of the list returns to the
  // trigger's position in the page (upstream `:467-494`). Escape closes and returns focus to the
  // trigger; base-ui also dismisses on an outside pointer.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open) return;
    const trigger = triggerRef.current;
    if (event.key === "Escape") {
      event.preventDefault();
      // Close through the one open-change path, so the expansion and its read state drop even
      // if base-ui's own Escape handling is skipped by the prevented default.
      handleOpenChange(false);
      trigger?.focus();
      return;
    }
    const menu = menuRef.current;
    if (event.key !== "Tab" || trigger === null || menu === null) return;
    const focusable = [...menu.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (event.target === trigger) {
      // Every list carries a control: a live row's toggle, a settled row's, or the section's.
      if (event.shiftKey) return;
      event.preventDefault();
      focusable[0]?.focus();
    } else if (event.shiftKey ? event.target === focusable[0] : event.target === focusable.at(-1)) {
      // Shift+Tab lands on the trigger itself; Tab continues from it to the control that follows
      // the trigger.
      if (event.shiftKey) event.preventDefault();
      trigger.focus();
    }
  };

  if (visibleCount === 0) return null;
  const live = liveRows.length > 0;

  const countLabel =
    liveRows.length > 0
      ? liveRows.length === 1
        ? `${liveRows.length} background job running`
        : `${liveRows.length} background jobs running`
      : visibleCount === 1
        ? `${visibleCount} background job`
        : `${visibleCount} background jobs`;

  const renderRow = (job: JobView) => (
    <ChatJobRow
      key={job.id}
      job={job}
      now={now}
      expanded={runtimeAvailable && expanded?.key === job.id}
      output={runtimeAvailable ? output?.read : undefined}
      runtimeAvailable={runtimeAvailable}
      copied={copiedKey === job.id}
      killState={killPhase?.key === job.id ? killPhase.state : "idle"}
      onToggle={runtimeAvailable ? toggleOutput : () => {}}
      onPressKill={runtimeAvailable ? pressKill : () => {}}
      onCopy={copyJobOutput}
    />
  );

  return (
    <div onKeyDown={onKeyDown}>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger
          ref={triggerRef}
          render={
            <button
              type="button"
              className={cn(styles.trigger, className)}
              aria-label={countLabel}
              data-chat-header-jobs=""
              data-chat-jobs-mark={live ? "running" : "layers"}
            >
              {live ? (
                <StateDot state="ongoing" className={styles.triggerMark} />
              ) : (
                <IconLayersRegular size={14} className={styles.triggerMark} />
              )}
              <span className={styles.count}>{countLabel}</span>
              <IconChevronDownRegular
                size={12}
                className={cn(styles.chevron, open && styles.triggerOpen)}
              />
            </button>
          }
        />
        <PopoverPortal>
          <PopoverPositioner
            side="bottom"
            align="start"
            sideOffset={5}
            collisionPadding={12}
            className={styles.positioner}
          >
            <PopoverPopup aria-label={LIST_LABEL} initialFocus={false} className={styles.popup}>
              <MenuSurface ref={menuRef} className={styles.menu}>
                <ul className={styles.menuBody} aria-label={LIST_LABEL}>
                  {liveRows.length > 0 ? (
                    <li className={styles.sectionHeader} aria-hidden="true">
                      {SECTION_LIVE}
                    </li>
                  ) : null}
                  {liveRows.map(renderRow)}
                  {settledRows.length > 0 ? (
                    <li className={styles.sectionHeader}>
                      <button
                        type="button"
                        className={styles.sectionToggle}
                        aria-expanded={settledExpanded}
                        onClick={toggleSettled}
                      >
                        <IconChevronDownRegular
                          size={12}
                          className={cn(
                            styles.sectionChevron,
                            settledExpanded && styles.sectionChevronOpen,
                          )}
                        />
                        {settledSectionLabel(settledRows.length)}
                      </button>
                      <button type="button" className={styles.sectionClear} onClick={clearSettled}>
                        {SECTION_CLEAR}
                      </button>
                    </li>
                  ) : null}
                  {settledExpanded ? settledRows.map(renderRow) : null}
                </ul>
              </MenuSurface>
            </PopoverPopup>
          </PopoverPositioner>
        </PopoverPortal>
      </Popover>
    </div>
  );
}
