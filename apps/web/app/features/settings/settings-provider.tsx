/**
 * The settings route's one read and its one write.
 *
 * The host owns the settings document; this provider asks for it once per
 * connection, keeps the last answer, and replaces it with the host's full view
 * after every successful write. Pages inside the Outlet never call the client
 * themselves: a page edits a draft and calls `save`, so two pages can never race
 * two different cached views. The provider is also the honest place for the
 * read's absent states: loading while the transport is not open yet,
 * `unavailable` with a retry when the host refuses the read.
 *
 * `save` is host-first: it awaits the write and only then replaces the cache. A
 * refused write rethrows with the host's own `cause`, so the calling page keeps
 * its draft and states the failure; the cache still holds the last accepted
 * view.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { SettingsPatch, SettingsView } from "@durable-agents/contracts";
import { Button } from "@durable-agents/ui-primitives";

import { useClient } from "../../client.tsx";
import { errorMessage } from "../../lib/error-message.ts";
import styles from "./settings-provider.module.css";

type SettingsStatus = "loading" | "ready" | "unavailable";

export interface SettingsContextValue {
  readonly status: SettingsStatus;
  /** The last accepted host view; null until the first successful read. */
  readonly view: SettingsView | null;
  readonly error: string | null;
  /** Ask the host again after an unavailable read. */
  readonly retry: () => void;
  /** Merge one patch; resolves with the host's full view and replaces the cache. */
  readonly save: (patch: SettingsPatch) => Promise<SettingsView>;
}

/**
 * The context itself is exported for the section tests: they render one page
 * against a ready view and a `save` spy instead of opening a transport.
 */
export const SettingsContext = createContext<SettingsContextValue | null>(null);

const LOAD_FAILED = "Could not load settings";

/** The provider's value, or the throw that names a consumer outside it. */
export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (value === null) throw new Error("useSettings must be used inside SettingsProvider");
  return value;
}

/** The loaded view for a page that only mounts under the provider's ready state. */
export function useSettingsView(): SettingsView {
  const { view } = useSettings();
  if (view === null) throw new Error("useSettingsView needs a loaded settings view");
  return view;
}

type LoadState =
  | { readonly status: "loading"; readonly view: null; readonly error: null }
  | {
      readonly status: "ready";
      readonly generation: string | null;
      readonly view: SettingsView;
      readonly error: null;
    }
  | {
      readonly status: "unavailable";
      readonly generation: string | null;
      readonly view: null;
      readonly error: string;
    };

const LOADING: LoadState = { status: "loading", view: null, error: null };

export interface SettingsProviderProps {
  readonly children: ReactNode;
}

/**
 * One read per transport and one cached view. `retry` re-runs the read without
 * touching the cached value until the host answers again.
 */
export function SettingsProvider({ children }: SettingsProviderProps) {
  const {
    link,
    generation,
    runtimeReady,
    readSettings,
    writeSettings,
    error: clientError,
  } = useClient();
  const available = runtimeReady !== false && link !== null;
  const [state, setState] = useState<LoadState>(LOADING);
  const [attempt, setAttempt] = useState(0);
  // A connection that failed before the socket opened is unavailable, not an
  // eternal loading line. The app's client error is the host's words.
  const transportError = link === null ? clientError : null;

  useEffect(() => {
    // The read needs the open transport. The provider stays in its loading state
    // while the socket is being opened; a failed connection renders the client's
    // error below. The state settles only in the read's own answer, so the effect
    // never writes synchronously.
    if (!available) return;
    let cancelled = false;
    void readSettings().then(
      (view) => {
        if (!cancelled) setState({ status: "ready", generation, view, error: null });
      },
      (cause: unknown) => {
        if (!cancelled) {
          setState({
            status: "unavailable",
            generation,
            view: null,
            error: errorMessage(cause, LOAD_FAILED),
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [available, generation, readSettings, attempt]);

  const retry = useCallback(() => {
    setState(LOADING);
    setAttempt((current) => current + 1);
  }, []);

  const save = useCallback(
    async (patch: SettingsPatch): Promise<SettingsView> => {
      if (!available)
        throw new Error("The host runtime is unavailable. Settings cannot be changed.");
      const next = await writeSettings(patch);
      setState((current) =>
        current.status === "ready" && current.generation === generation
          ? { status: "ready", generation, view: next, error: null }
          : current,
      );
      return next;
    },
    [available, generation, writeSettings],
  );

  const value = useMemo<SettingsContextValue>(
    () => ({ status: state.status, view: state.view, error: state.error, retry, save }),
    [state.status, state.view, state.error, retry, save],
  );

  if (link !== null && !available) {
    return (
      <div className={styles.state} role="status">
        Settings are unavailable while the host runtime is paused. Last received settings may be
        stale.
      </div>
    );
  }

  if ((state.status === "loading" || state.generation !== generation) && transportError === null) {
    return (
      <div className={styles.state} role="status">
        Loading settings…
      </div>
    );
  }

  if (state.status === "unavailable" || transportError !== null) {
    return (
      <div className={styles.state}>
        <p className={styles.error} role="alert">
          {state.status === "unavailable" ? state.error : transportError}
        </p>
        <Button type="button" variant="outline" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
