import { Component, type ReactNode } from "react";

import styles from "./chat-row-boundary.module.css";

/**
 * One transcript row's render boundary: a component throw costs that row, not the
 * conversation and the composer draft.
 *
 * The reference wraps each turn in a boundary keyed on a STRUCTURAL signature
 * (`message-render-boundary.tsx:1-60`): ids, roles and count, never the per-token text,
 * because a key that moves with content length would remount every boundary on every
 * streamed token. DA passes the turn's structural signature from the message list; a
 * structural change (a new entry in the turn) remounts the boundary and clears the
 * error. Unlike the reference, which re-throws an unknown error to the root, this
 * boundary keeps every failure in the row: a malformed row must not blank the
 * conversation, so the fallback names the turn and states the message.
 *
 * The bounded retry is the reference's: a transient module-load failure (a lazy chunk
 * that fails to arrive) is retried five times on a timer before the fallback stands. A
 * deterministic render error gets no retry — the same props throw the same way — and a
 * server render has no boundary at all (React does not catch render errors during SSR),
 * which is the named residual.
 */

/** Consecutive transient retries before the fallback stands, the reference's cap. */
export const MAX_TRANSIENT_RETRIES = 5;

const TRANSIENT_RENDER_ERROR =
  /(ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module)/i;

/** True for the browser's module-load failure, the one render error a retry can heal. */
export function isTransientRenderError(error: unknown): boolean {
  return error instanceof Error && TRANSIENT_RENDER_ERROR.test(error.message);
}

export interface ChatRowBoundaryProps {
  /** The turn whose row this boundary guards; the fallback names it. */
  readonly turn: number;
  /** The turn's structural signature: ids/roles/count, never the streamed text. */
  readonly resetKey: string;
  readonly children: ReactNode;
}

interface ChatRowBoundaryState {
  readonly error: Error | null;
  /** The structural key `error` was caught under; a different key is a different row. */
  readonly resetKey: string;
}

export class ChatRowBoundary extends Component<ChatRowBoundaryProps, ChatRowBoundaryState> {
  override state: ChatRowBoundaryState = { error: null, resetKey: "" };

  #retryTimer: number | null = null;

  #transientRetries = 0;

  static getDerivedStateFromError(error: Error): Partial<ChatRowBoundaryState> {
    return { error };
  }

  /**
   * A structural change is a different row: clear the error in the same render. (Adjusting
   * state during render, not `componentDidUpdate`, is the pattern this tree's lint
   * requires, and it avoids a second render pass.)
   */
  static getDerivedStateFromProps(
    props: ChatRowBoundaryProps,
    state: ChatRowBoundaryState,
  ): Partial<ChatRowBoundaryState> | null {
    if (state.resetKey === props.resetKey) return null;
    return { resetKey: props.resetKey, error: null };
  }

  override componentDidCatch(error: Error): void {
    // Only a transient module load heals on its own; a render bug would throw again on
    // every retry, so the fallback stands immediately.
    if (!isTransientRenderError(error) || this.#transientRetries >= MAX_TRANSIENT_RETRIES) return;
    if (typeof window === "undefined") return;
    this.#transientRetries += 1;
    this.#retryTimer = window.setTimeout(() => {
      this.#retryTimer = null;
      this.setState({ error: null });
    }, 0);
  }

  override componentDidUpdate(
    previous: ChatRowBoundaryProps,
    previousState: ChatRowBoundaryState,
  ): void {
    // Field writes only: the error itself is cleared by getDerivedStateFromProps or the
    // retry timer, so this pass never schedules a render of its own.
    const structurallyDifferent = previous.resetKey !== this.props.resetKey;
    const recovered = previousState.error !== null && this.state.error === null;
    if (!structurallyDifferent && !recovered) return;
    // A different row, or a retry that rendered: the old budget no longer applies.
    this.#transientRetries = 0;
    if (this.#retryTimer !== null) {
      window.clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
  }

  override componentWillUnmount(): void {
    if (this.#retryTimer !== null) window.clearTimeout(this.#retryTimer);
  }

  override render(): ReactNode {
    const error = this.state.error;
    if (error === null) return this.props.children;
    const label = this.props.turn > 0 ? `Turn ${this.props.turn}` : "This part of the conversation";
    return (
      <div role="alert" data-chat-row-error={this.props.turn} className={styles.rowError}>
        <p className={styles.title}>{label} could not be displayed.</p>
        <p className={styles.message}>{error.message}</p>
      </div>
    );
  }
}
