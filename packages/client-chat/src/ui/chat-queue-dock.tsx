import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { SessionQueueAction, SessionQueueItemView } from "@durable-agents/contracts";
import {
  IconCheckRegular,
  IconChevronDownRegular,
  IconChevronUpRegular,
  IconCloseRegular,
  IconEditRegular,
  IconMessageRegular,
  IconSendRegular,
  IconStopMedium,
  IconTrashMedium,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@durable-agents/ui-primitives";

import type { ParkedQueueRow } from "../composer-parked-store.ts";
import { ChatRecoveredInputs, type ChatRecoveredInputsProps } from "./chat-recovered-inputs.tsx";
import styles from "./chat-queue-dock.module.css";

/**
 * Upstream's en queue.* copy, verbatim (this repo has no i18n: the reference's English strings
 * are the local copy). The count and the attachment marker are the two local extensions:
 * the wire's row carries a non-text part count rather than upstream's durable attachment refs.
 * The paused block is the third: a Stop parks the rows client-side instead of withdrawing them,
 * so this dock states that they are halted rather than queued.
 */
const COPY = {
  count: (n: number) => `${n} queued messages`,
  sending: "Sending…",
  file: (name: string) => `Queued file ${name}`,
  attachmentCount: (n: number) => `${n} attachment${n === 1 ? "" : "s"}`,
  edit: "Edit queued message",
  editUnsupported: "Contains non-text content; editing is not supported yet",
  save: "Save queued message",
  cancelEdit: "Cancel editing",
  remove: "Remove queued message",
  steer: "Steer queued message",
  steerUnavailable: "Steering is available only while the agent is running",
  editFailed: "Edit failed: this message may have already started sending.",
  removeFailed: "Removal failed: this message may have already started sending.",
  steerFailed: "Steering failed. Try again.",
  paused: "Paused",
  // The banner's label already says "Paused", so the count states the number alone.
  pausedCount: (n: number) => `${n} message${n === 1 ? "" : "s"}`,
  resume: "Resume paused messages",
  resumeLabel: "Resume",
  resuming: "Resuming paused messages",
  resumingLabel: "Resuming…",
  resumeFailed: "Resume failed. Try again.",
  editParked: "Edit paused message",
  deleteParked: "Delete paused message",
  saveParked: "Save paused message",
  parkedTextOnly: "Text only",
  parkedAttachmentsNotKept: "Sends text only — its attachments were not kept",
} as const;

const EMPTY_QUEUE: readonly SessionQueueItemView[] = [];
const EMPTY_PENDING: readonly QueuePendingRow[] = [];
const EMPTY_PARKED: readonly ParkedQueueRow[] = [];

/**
 * One locally-pending queued submission: the page sent it and the host has not carried it
 * on the view's queue yet. Upstream's `pendingSubmissions` store row, carried as page props here.
 */
export type QueuePendingRow = {
  /** The submission id the host returned; it becomes the queue row's own id. */
  readonly id: string;
  readonly text: string;
  /** The submitted attachment names; the wire carries no preview for a pending row. */
  readonly attachments?: readonly string[];
};

type ChatQueueDockProps = {
  /**
   * `SessionView.queue`: inputs admitted while a run was live and still waiting for its
   * boundary, oldest first. Absent or empty draws nothing.
   */
  queue?: readonly SessionQueueItemView[] | undefined;
  /** The page's own submissions the host has not acknowledged with a queue row yet. */
  pending?: readonly QueuePendingRow[] | undefined;
  /**
   * The rows a Stop parked. The host withdrew them with the abort, so they exist only here
   * until the reader resumes, edits or deletes them; nothing fires on its own.
   */
  parked?: readonly ParkedQueueRow[] | undefined;
  /** Host-owned stopped inputs are never part of this queue or the local parked list. */
  recovered?: ChatRecoveredInputsProps | undefined;
  /** The live run: steer is available only while it runs (upstream's `running`). */
  running: boolean;
  /**
   * `session.updateQueue`. A rejection is the action's failure; the dock reports upstream's
   * failure copy through `onError`. Absent means the caller holds no write, which is
   * Upstream's `queueMutable === false` branch: the rows render without actions.
   */
  onUpdate?: ((itemId: string, action: SessionQueueAction) => Promise<void>) | undefined;
  /**
   * Resume every parked row, in order. The page submits each row's text as it is and drops the
   * row only once the host accepted that submit, so a refused resume leaves the row parked.
   * Absent means the caller cannot submit, and the banner renders without its action.
   */
  onResumeParked?: (() => Promise<void>) | undefined;
  /** Replace one parked row's text. Absent leaves the row uneditable. */
  onEditParked?: ((id: string, text: string) => void) | undefined;
  /** Drop one parked row without sending it. Absent leaves the row undeletable. */
  onDeleteParked?: ((id: string) => void) | undefined;
  /** Where a failure copy goes: the page's error line (upstream's `notify('error', …)`). */
  onError: (message: string) => void;
};

/**
 * The row's editable text: upstream disables edit for a row carrying any non-text block, since
 * its inline editor holds text only. The local row states that as its part count.
 */
function editableTextOf(row: SessionQueueItemView): string | null {
  return (row.attachments ?? 0) > 0 ? null : row.text;
}

/** Upstream's InlineEditor, kept local: the dock is its only call site in this host. */
function QueueInlineEditor({
  value,
  label,
  onChange,
  onSave,
  onCancel,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) return;
    const fit = (): void => {
      node.style.height = "auto";
      // scrollHeight excludes the border that the border-box height includes.
      node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => fit());
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [value]);
  return (
    <textarea
      ref={ref}
      autoFocus
      rows={1}
      className={styles.editor}
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          onCancel();
          return;
        }
        // keyCode 229 is the legacy IME-composition signal engines emit without isComposing.
        const composing =
          event.nativeEvent.isComposing || Reflect.get(event.nativeEvent, "keyCode") === 229;
        if (event.key !== "Enter" || event.shiftKey || composing) return;
        event.preventDefault();
        onSave();
      }}
    />
  );
}

/** One row action: upstream's tooltipped icon button, with its disabled hint as a native title. */
function QueueAction({
  label,
  title,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  title?: string | undefined;
  disabled?: boolean | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      {/* The trigger's own `disabled` only suppresses the tooltip (base-ui): the row's
          disabled state has to ride the rendered button, which is also what makes the
          reference's disabled hint a native title. */}
      <TooltipTrigger
        render={
          <button
            type="button"
            className={styles.action}
            aria-label={label}
            {...(title === undefined ? {} : { title })}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Queue strip, ported from upstream's `QueueDock`
 * (`packages/client/ui-conversation/src/client/queue/QueueDock.tsx:100-387`): one item
 * renders directly; multiple items default to a collapsible count header; an empty queue
 * renders nothing. The page's locally-pending submissions show sending status and
 * disabled actions until their host queue rows arrive.
 *
 * The paused section is this host's own: Stop withdraws the host queue, and the page parks the
 * rows it captured here. Parked rows are never collapsed behind the count header — the reader
 * pressed Stop to reach them, so the strip is always open while one exists and the banner names
 * the halt. Deleting a parked row is a local drop; resuming hands every row to the page.
 */
export function ChatQueueDock({
  queue,
  pending,
  parked,
  recovered,
  running,
  onUpdate,
  onResumeParked,
  onEditParked,
  onDeleteParked,
  onError,
}: ChatQueueDockProps) {
  const parkedRows = parked ?? EMPTY_PARKED;
  const rows = queue ?? EMPTY_QUEUE;
  const pendingRows = pending ?? EMPTY_PENDING;
  // Upstream's `queueMutable`: its fact is the subagent address mode; this host's is whether
  // the caller holds the mutation write at all.
  const queueMutable = onUpdate !== undefined;
  const [editing, setEditing] = useState<{ readonly id: string; readonly text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const [collapsed, setCollapsed] = useState(true);
  const listId = useId();
  const queuedCount = rows.length + pendingRows.length;
  const rowCount = queuedCount + parkedRows.length;
  const paused = parkedRows.length > 0;

  /* A row's state resets when the host data behind it changes: an emptied dock collapses
     again and an editor whose row was placed or withdrawn closes. Both are the
     reference's own data-reset effects, not a value derived from props. A parked row is
     local, so it keeps its editor open. */
  /* oxlint-disable react-hooks/set-state-in-effect -- the view's queue is the external data. */
  useEffect(() => {
    if (rowCount === 0 && !collapsed) setCollapsed(true);
    if (editing === null) return;
    const inQueue = queueMutable && rows.some((row) => row.id === editing.id);
    const inParked = parkedRows.some((row) => row.id === editing.id);
    if (!inQueue && !inParked) setEditing(null);
  }, [collapsed, editing, parkedRows, queueMutable, rowCount, rows]);
  /* oxlint-enable react-hooks/set-state-in-effect */

  // Hooks run in the same order every render, including the render that draws nothing.
  /* A strip that empties itself must hand focus somewhere: an unmounted focused button drops focus
     to <body>, so the reader's next Tab starts at the top of the page instead of at the composer. */
  const hadRows = useRef(rowCount > 0);
  useEffect(() => {
    if (hadRows.current && rowCount === 0) {
      document.getElementById("chat-composer-input")?.focus({ preventScroll: true });
    }
    hadRows.current = rowCount > 0;
  }, [rowCount]);

  const stopped = recovered === undefined ? null : <ChatRecoveredInputs {...recovered} />;
  if (rowCount === 0) return stopped;

  const interactionActive = queueMutable && (editing !== null || busy !== null);
  // Stop is the reader asking to see what they queued, so a paused strip never hides its rows
  // behind the count header.
  const expanded = paused || !collapsed || interactionActive;
  const listVisible = rowCount === 1 || expanded;

  const applyAction = async (
    itemId: string,
    action: SessionQueueAction,
    failure: string,
  ): Promise<boolean> => {
    if (onUpdate === undefined) return false;
    setBusy(itemId);
    try {
      await onUpdate(itemId, action);
      return true;
    } catch {
      onError(failure);
      return false;
    } finally {
      setBusy((current) => (current === itemId ? null : current));
    }
  };

  const saveEdit = async (): Promise<void> => {
    if (editing === null || editing.text.trim() === "") return;
    // A parked row is edited here, not on the host: the abort already withdrew its queue row.
    if (parkedRows.some((row) => row.id === editing.id)) {
      onEditParked?.(editing.id, editing.text);
      setEditing(null);
      return;
    }
    if (await applyAction(editing.id, { kind: "edit", text: editing.text }, COPY.editFailed)) {
      setEditing(null);
    }
  };

  /** Hand every parked row to the page, which submits them in order and drops each on acceptance. */
  const resumeAll = async (): Promise<void> => {
    if (onResumeParked === undefined || resuming) return;
    setResuming(true);
    try {
      await onResumeParked();
    } catch {
      onError(COPY.resumeFailed);
    } finally {
      setResuming(false);
    }
  };

  return (
    <TooltipProvider delay={500}>
      {stopped}
      <div
        className={styles.dock}
        data-queue-dock=""
        {...(paused ? { "data-paused-queue": "" } : {})}
      >
        <div className={styles.panel}>
          {paused ? (
            <div className={styles.paused}>
              <span className={styles.lead} aria-hidden="true">
                <IconStopMedium size={14} />
              </span>
              <span className={styles.pausedLabel}>{COPY.paused}</span>
              {/* A live region that outlives its changes: a resumed or deleted row announces the
                  new count instead of the strip silently shrinking. */}
              <span className={styles.pausedCount} role="status">
                {COPY.pausedCount(parkedRows.length)}
              </span>
              {onResumeParked === undefined ? null : (
                <button
                  type="button"
                  className={styles.resume}
                  // The name follows the phase, so it contains the visible text in both states.
                  aria-label={resuming ? COPY.resuming : COPY.resume}
                  disabled={resuming || editing !== null}
                  onClick={() => {
                    void resumeAll();
                  }}
                >
                  {resuming ? COPY.resumingLabel : COPY.resumeLabel}
                </button>
              )}
            </div>
          ) : null}
          {/* The count header counts what is still queued on the host. A parked row is not
              queued — the banner above states it — so a strip holding only paused rows has no
              header, and while one is parked the header cannot fold the list away. */}
          {queuedCount > 1 ? (
            <button
              type="button"
              className={styles.header}
              aria-controls={listId}
              aria-expanded={expanded}
              disabled={paused || interactionActive}
              onClick={() => {
                setCollapsed((value) => !value);
              }}
            >
              <span className={styles.lead} aria-hidden="true">
                <IconMessageRegular size={14} />
              </span>
              <span className={styles.count}>{COPY.count(queuedCount)}</span>
              {!listVisible && pendingRows.length > 0 ? (
                <span className={styles.status} role="status">
                  {COPY.sending}
                </span>
              ) : null}
              <span className={styles.chevron} aria-hidden="true">
                {expanded ? (
                  <IconChevronDownRegular size={14} />
                ) : (
                  <IconChevronUpRegular size={14} />
                )}
              </span>
            </button>
          ) : null}
          <ul id={listId} className={styles.list} hidden={!listVisible}>
            {listVisible
              ? parkedRows.map((row) => (
                  <li
                    key={`parked:${row.id}`}
                    className={`${styles.row} ${styles.parkedRow}`}
                    data-parked-row=""
                  >
                    {rowCount === 1 ? (
                      <span className={styles.lead} aria-hidden="true">
                        <IconMessageRegular size={14} />
                      </span>
                    ) : null}
                    {editing?.id === row.id ? (
                      <QueueInlineEditor
                        value={editing.text}
                        label={COPY.editParked}
                        onChange={(value) => {
                          setEditing({ id: row.id, text: value });
                        }}
                        onSave={() => {
                          void saveEdit();
                        }}
                        onCancel={() => {
                          setEditing(null);
                        }}
                      />
                    ) : (
                      <>
                        {(row.attachmentCount ?? 0) > 0 ? (
                          <span
                            className={styles.attachmentCount}
                            title={COPY.parkedAttachmentsNotKept}
                          >
                            {COPY.attachmentCount(row.attachmentCount ?? 0)}
                          </span>
                        ) : null}
                        <span className={styles.preview}>{row.text}</span>
                        {(row.attachmentCount ?? 0) > 0 ? (
                          <span className={styles.parkedNote}>
                            {COPY.parkedTextOnly}
                            {/* The sentence is text, not a title: "Text only" alone does not say
                                anything was lost, and `aria-label` on a generic span is dropped. */}
                            <span className={styles.visuallyHidden}>
                              {COPY.parkedAttachmentsNotKept}
                            </span>
                          </span>
                        ) : null}
                      </>
                    )}
                    <div className={styles.actions}>
                      {editing?.id === row.id ? (
                        <>
                          <QueueAction
                            label={COPY.saveParked}
                            disabled={resuming || editing.text.trim() === ""}
                            onClick={() => {
                              void saveEdit();
                            }}
                          >
                            <IconCheckRegular size={14} />
                          </QueueAction>
                          <QueueAction
                            label={COPY.cancelEdit}
                            disabled={resuming}
                            onClick={() => {
                              setEditing(null);
                            }}
                          >
                            <IconCloseRegular size={14} />
                          </QueueAction>
                        </>
                      ) : (
                        <>
                          <QueueAction
                            label={COPY.editParked}
                            disabled={resuming || onEditParked === undefined}
                            onClick={() => {
                              setEditing({ id: row.id, text: row.text });
                            }}
                          >
                            <IconEditRegular size={14} />
                          </QueueAction>
                          <QueueAction
                            label={COPY.deleteParked}
                            disabled={resuming || onDeleteParked === undefined}
                            onClick={() => {
                              onDeleteParked?.(row.id);
                            }}
                          >
                            <IconTrashMedium size={14} />
                          </QueueAction>
                        </>
                      )}
                    </div>
                  </li>
                ))
              : null}
            {listVisible
              ? rows.map((row) => {
                  const text = editableTextOf(row);
                  return (
                    <li key={row.id} className={styles.row}>
                      {/* A single-item strip has no count header, so the row carries the glyph. */}
                      {rowCount === 1 ? (
                        <span className={styles.lead} aria-hidden="true">
                          <IconMessageRegular size={14} />
                        </span>
                      ) : null}
                      {editing?.id === row.id ? (
                        <QueueInlineEditor
                          value={editing.text}
                          label={COPY.edit}
                          onChange={(value) => {
                            setEditing({ id: row.id, text: value });
                          }}
                          onSave={() => {
                            void saveEdit();
                          }}
                          onCancel={() => {
                            setEditing(null);
                          }}
                        />
                      ) : (
                        <>
                          {(row.attachments ?? 0) > 0 ? (
                            <span
                              className={styles.attachmentCount}
                              aria-label={COPY.attachmentCount(row.attachments ?? 0)}
                            >
                              {COPY.attachmentCount(row.attachments ?? 0)}
                            </span>
                          ) : null}
                          <span className={styles.preview}>{row.text}</span>
                        </>
                      )}
                      {queueMutable ? (
                        <div className={styles.actions}>
                          {editing?.id === row.id ? (
                            <>
                              <QueueAction
                                label={COPY.save}
                                disabled={busy !== null || editing.text.trim() === ""}
                                onClick={() => {
                                  void saveEdit();
                                }}
                              >
                                <IconCheckRegular size={14} />
                              </QueueAction>
                              <QueueAction
                                label={COPY.cancelEdit}
                                disabled={busy !== null}
                                onClick={() => {
                                  setEditing(null);
                                }}
                              >
                                <IconCloseRegular size={14} />
                              </QueueAction>
                            </>
                          ) : (
                            <>
                              <QueueAction
                                label={COPY.edit}
                                title={text === null ? COPY.editUnsupported : undefined}
                                disabled={busy !== null || text === null}
                                onClick={() => {
                                  if (text !== null) setEditing({ id: row.id, text });
                                }}
                              >
                                <IconEditRegular size={14} />
                              </QueueAction>
                              <QueueAction
                                label={COPY.remove}
                                disabled={busy !== null}
                                onClick={() => {
                                  void applyAction(row.id, { kind: "remove" }, COPY.removeFailed);
                                }}
                              >
                                <IconTrashMedium size={14} />
                              </QueueAction>
                              <QueueAction
                                label={COPY.steer}
                                title={running ? undefined : COPY.steerUnavailable}
                                disabled={busy !== null || !running}
                                onClick={() => {
                                  void applyAction(row.id, { kind: "steer" }, COPY.steerFailed);
                                }}
                              >
                                <IconSendRegular size={14} />
                              </QueueAction>
                            </>
                          )}
                        </div>
                      ) : null}
                    </li>
                  );
                })
              : null}
            {listVisible
              ? pendingRows.map((submission) => (
                  <li
                    key={submission.id}
                    className={`${styles.row} ${styles.pendingRow}`}
                    data-submission-echo=""
                  >
                    {rowCount === 1 ? (
                      <span className={styles.lead} aria-hidden="true">
                        <IconMessageRegular size={14} />
                      </span>
                    ) : null}
                    {(submission.attachments?.length ?? 0) > 0 ? (
                      <span className={styles.attachments}>
                        {(submission.attachments ?? []).map((name, index) => (
                          <span
                            key={`${name}:${index}`}
                            className={styles.file}
                            title={name}
                            aria-label={COPY.file(name)}
                          >
                            <span className={styles.fileName}>{name}</span>
                          </span>
                        ))}
                      </span>
                    ) : null}
                    <span className={styles.preview}>{submission.text}</span>
                    <span className={styles.status} role="status">
                      {COPY.sending}
                    </span>
                    {queueMutable ? (
                      <div className={styles.actions}>
                        <button
                          type="button"
                          className={styles.action}
                          aria-label={COPY.edit}
                          title={COPY.sending}
                          disabled
                        >
                          <IconEditRegular size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.action}
                          aria-label={COPY.remove}
                          title={COPY.sending}
                          disabled
                        >
                          <IconTrashMedium size={14} />
                        </button>
                        <button
                          type="button"
                          className={styles.action}
                          aria-label={COPY.steer}
                          title={COPY.sending}
                          disabled
                        >
                          <IconSendRegular size={14} />
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))
              : null}
          </ul>
        </div>
      </div>
    </TooltipProvider>
  );
}
