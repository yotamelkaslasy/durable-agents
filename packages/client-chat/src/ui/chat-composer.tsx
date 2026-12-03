import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  IconSendMedium,
  IconStopMedium,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import type { ChatAttachment } from "../composer/chat-attachments.ts";
import { ChatAttachmentRail } from "./chat-attachment-rail.tsx";
import styles from "./chat-composer.module.css";

/** A session with no recorded prompts: one identity, so a selector never returns a fresh array. */
const NO_HISTORY: readonly string[] = Object.freeze([]);

type ChatComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  disabled?: boolean;
  running?: boolean;
  hasQueue?: boolean;
  placeholder?: string;
  variant?: "centered" | "docked";
  leading?: ReactNode;
  trailing?: ReactNode;
  footer?: ReactNode;
  onStop?: () => void;
  /**
   * The prompts this session already sent, oldest first. ArrowUp walks back through them from an
   * empty composer and ArrowDown walks forward; editing a recalled prompt ends the walk.
   */
  history?: readonly string[] | undefined;
  /** The reader's own textarea handle, so the caret-anchored menu can measure it. */
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  attachments?: readonly ChatAttachment[];
  onRemoveAttachment?: (id: string) => void;
};

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  disabled = false,
  running = false,
  hasQueue = false,
  placeholder = "Message",
  variant = "docked",
  leading,
  trailing,
  footer,
  onStop,
  history,
  textareaRef,
  attachments,
  onRemoveAttachment,
}: ChatComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? internalRef;
  const docked = variant === "docked";
  const hasAttachments = (attachments?.length ?? 0) > 0;
  const prompts = history ?? NO_HISTORY;
  /**
   * The prompt the walk is standing on, held with its text rather than its index alone: a send
   * clears the composer, and `value === walk.text` then stops matching on its own, so a stale walk
   * can never recall into a box the reader has moved on from. No effect, no reset path to forget.
   */
  const [walk, setWalk] = useState<{ readonly index: number; readonly text: string } | null>(null);
  const walking = walk !== null && walk.text === value;

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [ref, variant]);

  /** Put one recalled prompt in the box and remember where the walk is. */
  function recall(list: readonly string[], index: number): void {
    const text = list[index] ?? "";
    if (text === "") {
      setWalk(null);
      onChange("");
      return;
    }
    setWalk({ index, text });
    onChange(text);
  }

  /**
   * Up/down history, the reference's "press the up/down arrow keys in an empty composer to recall
   * and reuse previous prompts" (`website/docs/user-guide/desktop.md:200`).
   *
   * Two owners guard this key outside the composer, and both keep their say: the trigger menu's
   * capture listener on this textarea consumes ArrowUp/ArrowDown while it is open
   * (`hooks/use-chat-trigger-menu.ts`), and a modifier means another binding (caret selection,
   * word motions) so the reader gets the plain key back. A caret mid-text is not an empty
   * composer, so a non-empty box with no walk leaves the arrows to the caret.
   */
  function onArrowKey(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    // An IME's candidate window owns the arrows. keyCode 229 is the legacy signal engines emit
    // without isComposing — the same guard the Enter branch below and the dock's editor use.
    if (event.nativeEvent.isComposing || Reflect.get(event.nativeEvent, "keyCode") === 229) return;
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (prompts.length === 0) return;
    if (!walking && value !== "") return;
    const up = event.key === "ArrowUp";
    // ArrowDown on an empty composer has nowhere to walk to.
    if (!up && !walking) return;
    event.preventDefault();
    if (up) {
      if (walk === null || !walking) {
        recall(prompts, prompts.length - 1);
        return;
      }
      recall(prompts, Math.max(0, walk.index - 1));
      return;
    }
    if (walk === null) return;
    recall(prompts, walk.index + 1);
  }

  return (
    <form
      aria-label="Composer"
      onSubmit={onSubmit}
      data-composer-variant={variant}
      className={cn(styles.form, docked ? undefined : styles.formPadded)}
    >
      <div data-composer-surface="" className={styles.relativeIsolate}>
        <InputGroup className={styles.composerCard} dim={false} data-has-queue-content={hasQueue}>
          <ChatAttachmentRail
            attachments={[...(attachments ?? [])]}
            onRemove={onRemoveAttachment ?? (() => {})}
            disabled={running}
          />
          <InputGroupTextarea
            id="chat-composer-input"
            name="chat-composer-input"
            ref={ref}
            value={value}
            rows={docked ? 2 : 5}
            placeholder={placeholder}
            disabled={disabled}
            aria-label="Message"
            className={cn(styles.scrollerFlex, docked ? styles.inputDocked : styles.inputExpanded)}
            onChange={(event) => {
              // A keystroke is the reader writing, not browsing: the walk ends with the recall.
              setWalk(null);
              onChange(event.target.value);
            }}
            onKeyDown={(event) => {
              // Enter and Shift+Enter/IME keep the composer's own rule; the arrows are history's.
              if (event.key === "Enter") {
                if (event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                // A plain Enter sends while a run is live too: the host admits the text as a
                // queued input and the dock carries it until its boundary (upstream's enter-queue
                // behavior). Stop, not a refused send, is how a run is interrupted.
                event.currentTarget.form?.requestSubmit();
                return;
              }
              if (event.key === "ArrowUp" || event.key === "ArrowDown") onArrowKey(event);
            }}
          />
          <InputGroupAddon
            align="block-end"
            data-composer-toolbar=""
            className={styles.toolbar}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("button")) return;
              ref.current?.focus({ preventScroll: true });
            }}
          >
            {leading === undefined || leading === null ? null : (
              <div data-composer-leading="" className={styles.leadingGroup}>
                {leading}
              </div>
            )}
            <div data-composer-trailing="" className={styles.trailingGroup}>
              {trailing}
              {running ? (
                <InputGroupButton
                  type="button"
                  variant="destructive"
                  size="icon-sm"
                  className={styles.stopButton}
                  onClick={onStop}
                  aria-label="Stop generating"
                  title="Press Escape twice to stop"
                >
                  <IconStopMedium className={styles.fillCurrent} />
                </InputGroupButton>
              ) : null}
              <InputGroupButton
                type="submit"
                size="icon-sm"
                className={styles.sendButton}
                disabled={disabled || (value.trim() === "" && !hasAttachments)}
                // While a run is live the same button queues its message for the run's next
                // boundary, and the reference names that mode on the button (input.send.queue).
                aria-label={running ? "Queue message" : "Send message"}
              >
                <IconSendMedium />
              </InputGroupButton>
            </div>
          </InputGroupAddon>
        </InputGroup>
      </div>
      {/* The readings belong to both phases: the hero shows the same footer row
          the docked seat does, and `:empty` is what hides it when there is
          nothing to read. */}
      <div data-composer-dock="" className={styles.dock}>
        {footer}
      </div>
    </form>
  );
}
