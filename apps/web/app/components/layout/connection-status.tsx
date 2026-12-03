import { StateDot, type StateDotState } from "@durable-agents/ui-primitives";

import { useClient, type ConnectionFailure, type ConnectionPhase } from "../../client.tsx";
import { useSidebar } from "./sidebar.tsx";
import styles from "./connection-status.module.css";

/**
 * Upstream's English connection copy
 * (`ui-settings-general/src/client/locales.ts`). The dot stays visible while
 * connected; Upstream's indicator leaves after a recovered confirmation. A terminal
 * refusal is not a reconnect: the page's own contract no longer matches the host, so
 * the row names the reload and its control performs it.
 */
const COPY = {
  connected: "Connected",
  reconnecting: "Reconnecting...",
  disconnected: "Disconnected",
  failed: "Reload to reconnect",
  reconnect: "Disconnected, reconnect now",
  restart: "Reconnecting, reconnect now",
  reload: "Reload to reconnect",
} as const;

const DOT: Record<ConnectionPhase, StateDotState> = {
  connected: "done",
  reconnecting: "ongoing",
  disconnected: "error",
  failed: "error",
};

export function ConnectionStatusView({
  phase,
  collapsed,
  onReconnect,
  onReload,
  failure = null,
}: {
  phase: ConnectionPhase;
  collapsed: boolean;
  onReconnect: () => void;
  onReload: () => void;
  /**
   * Why the connection is terminal. The label already names the reload outcome; the
   * host's own refusal message rides as the control's title, which is what a reader
   * needs when the reload does not help.
   */
  failure?: ConnectionFailure | null;
}) {
  const label = COPY[phase];
  const dot = <StateDot state={DOT[phase]} />;
  if (phase === "connected") {
    return (
      <div className={styles.status} role="status" aria-label={label} data-connection={phase}>
        {dot}
        {collapsed ? null : <span className={styles.label}>{label}</span>}
      </div>
    );
  }
  if (phase === "failed") {
    // The only recovery from a contract or business refusal: reload the page, which
    // loads code whose contract the host accepts again.
    return (
      <button
        type="button"
        className={styles.action}
        data-connection={phase}
        {...(failure === null ? {} : { "data-connection-failure": failure.code })}
        {...(failure === null ? {} : { title: failure.message })}
        aria-label={COPY.reload}
        onClick={onReload}
      >
        {dot}
        {collapsed ? null : <span className={styles.label}>{label}</span>}
      </button>
    );
  }
  const action = phase === "reconnecting" ? COPY.restart : COPY.reconnect;
  return (
    <button
      type="button"
      className={styles.action}
      data-connection={phase}
      aria-label={action}
      onClick={onReconnect}
    >
      {dot}
      {collapsed ? null : <span className={styles.label}>{label}</span>}
    </button>
  );
}

/** The shell's connection dot. Clicking a lost socket asks for an immediate reopen. */
export function ConnectionStatus() {
  const { connection, connectionFailure, reconnect } = useClient();
  const { state } = useSidebar();
  return (
    <ConnectionStatusView
      phase={connection}
      collapsed={state === "collapsed"}
      onReconnect={reconnect}
      onReload={() => window.location.reload()}
      failure={connectionFailure}
    />
  );
}
