import { useCallback, useEffect, useState } from "react";
import type {
  LspLogEntryView,
  LspLogView,
  LspServerStatusView,
  LspStatusView,
  WorkspaceRowView,
} from "@durable-agents/contracts";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Textarea,
} from "@durable-agents/ui-primitives";

import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { lspDraftFromServer, parseLspDraft, type LspServerDraft } from "./lsp-settings-draft.ts";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";
import styles from "./lsp-settings-page.module.css";

/** The operations the page calls; the route hands the transport-backed ones in. */
export interface LspSettingsClient {
  readonly status: () => Promise<LspStatusView>;
  readonly warm: (workspaceRoot: string) => Promise<LspStatusView>;
  readonly restart: () => Promise<LspStatusView>;
  readonly log: (limit?: number) => Promise<LspLogView>;
}

export interface LspSettingsPageProps {
  readonly client: LspSettingsClient;
  readonly workspaces: readonly WorkspaceRowView[];
}

const STATUS_FAILED = "Could not read the language-server status";
const SAVE_FAILED = "Could not save the language server";
const LOG_FAILED = "Could not read the language-server log";

/** One state label; the badge's tone follows `data-state`. */
function StateBadge({ state }: { readonly state: string }) {
  return <span className={styles.badge} data-state={state} role="img" aria-label={state}></span>;
}

/** The server's process list: each root, its state and pid, plus a failure's words. */
function WorkspaceRows({ server }: { readonly server: LspServerStatusView }) {
  return (
    <ul className={styles.workspaces}>
      {server.workspaces.map((workspace) => (
        <li key={workspace.root} className={styles.workspace}>
          <code className={styles.workspaceRoot}>{workspace.root}</code>
          <StateBadge state={workspace.state} />
          {workspace.pid === undefined ? null : (
            <span className={styles.pid}>pid {workspace.pid}</span>
          )}
          {workspace.error === undefined ? null : (
            <span className={styles.workspaceError}>{workspace.error}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The operational status card for the one server, or the unconfigured state. */
function ServerStatus({
  server,
  busy,
  onRestart,
  onLog,
}: {
  readonly server: LspServerStatusView | null;
  readonly busy: string | null;
  readonly onRestart: () => void;
  readonly onLog: () => void;
}) {
  if (server === null) {
    return <p className={styles.empty}>No language server is configured.</p>;
  }
  return (
    <div className={styles.servers}>
      <div className={styles.serverCard}>
        <div className={styles.serverHeader}>
          <div className={styles.serverIdentity}>
            <code className={styles.command}>{server.command}</code>
          </div>
          <div className={styles.serverActions}>
            <StateBadge state={server.state} />
            <Button type="button" variant="outline" onClick={onRestart} disabled={busy !== null}>
              Restart
            </Button>
            <Button type="button" variant="outline" onClick={onLog} disabled={busy !== null}>
              Log
            </Button>
          </div>
        </div>
        {server.error === undefined ? null : (
          <p className={styles.serverError} role="status">
            {server.error}
          </p>
        )}
        {server.workspaces.length === 0 ? (
          <p className={styles.idleLine}>No process started for this server.</p>
        ) : (
          <WorkspaceRows server={server} />
        )}
      </div>
    </div>
  );
}

/** Format one log line without a locale-dependent label. */
function formatLogEntry(entry: LspLogEntryView): string {
  const time = new Date(entry.at).toISOString().slice(11, 23);
  return `${time} ${entry.level.toUpperCase().padEnd(5)} ${entry.message}`;
}

/**
 * The language server: the operational surface (status, warm-up, restart, logs) and the one
 * `settings.lsp.vtsls` form. The host owns every rule; the page parses the draft, sends one
 * patch and repaints from the host's answer.
 */
export function LspSettingsPage({ client, workspaces }: LspSettingsPageProps) {
  const view = useSettingsView();
  const { save } = useSettings();
  const [draft, setDraft] = useState<LspServerDraft>(() =>
    lspDraftFromServer(view.settings.lsp.vtsls),
  );
  // The blank draft of an unconfigured host is not an error until the operator types.
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<LspStatusView | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [log, setLog] = useState<{ readonly entries: LspLogEntryView[] } | null>(null);
  const [logError, setLogError] = useState<string | null>(null);
  const [warmRoot, setWarmRoot] = useState(workspaces[0]?.path ?? "");

  const refresh = useCallback(async () => {
    try {
      const next = await client.status();
      setStatus(next);
      setStatusError(null);
    } catch (error: unknown) {
      setStatusError(errorMessage(error, STATUS_FAILED));
    }
  }, [client]);

  useEffect(() => {
    // The external system is the host's process table. Its first answer settles the
    // loading state; a later refresh comes from the page's own controls.
    let cancelled = false;
    client.status().then(
      (next) => {
        if (cancelled) return;
        setStatus(next);
        setStatusError(null);
      },
      (error: unknown) => {
        if (cancelled) return;
        setStatusError(errorMessage(error, STATUS_FAILED));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [client]);

  const parsed = parseLspDraft(draft);
  const draftProblem = "problem" in parsed ? parsed.problem : null;
  const shownDraftProblem = dirty || view.settings.lsp.vtsls !== undefined ? draftProblem : null;
  const server = status?.server ?? null;

  function updateDraft(field: keyof LspServerDraft, value: string): void {
    setDirty(true);
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function onSave(): Promise<void> {
    if (saving || "problem" in parsed) return;
    if (JSON.stringify(parsed.server) === JSON.stringify(view.settings.lsp.vtsls)) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await save({ lsp: { vtsls: parsed.server } });
      setDraft(lspDraftFromServer(saved.settings.lsp.vtsls));
      setDirty(false);
      await refresh();
    } catch (error: unknown) {
      setSaveError(errorMessage(error, SAVE_FAILED));
    } finally {
      setSaving(false);
    }
  }

  async function runStatusAction(
    label: string,
    action: () => Promise<LspStatusView>,
  ): Promise<void> {
    if (busy !== null) return;
    setBusy(label);
    setStatusError(null);
    try {
      setStatus(await action());
    } catch (error: unknown) {
      setStatusError(errorMessage(error, STATUS_FAILED));
    } finally {
      setBusy(null);
    }
  }

  async function openLog(): Promise<void> {
    setLogError(null);
    try {
      const answer = await client.log(200);
      setLog({ entries: [...answer.entries] });
    } catch (error: unknown) {
      setLogError(errorMessage(error, LOG_FAILED));
      setLog({ entries: [] });
    }
  }

  const rootForWarm = warmRoot === "" ? (workspaces[0]?.path ?? "") : warmRoot;
  const warmWorkspace = workspaces.find((workspace) => workspace.path === rootForWarm);
  const warmWorkspaceLabel =
    warmWorkspace?.title ?? (rootForWarm === "" ? "No workspace registered" : rootForWarm);

  return (
    <div className={page.page}>
      <SettingsPageHeader
        title="Language server"
        description="Configure the language server the lsp tool may query, warm it up and inspect its status."
        path={view.path}
      />

      <section className={styles.section} aria-labelledby="lsp-status-heading">
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle} id="lsp-status-heading">
              Status
            </h2>
            <p className={styles.sectionCopy}>
              Monitor the server's processes by workspace. It is ready after its handshake and any
              reported initial work finish.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void runStatusAction("refresh", () => client.status())}
            disabled={busy !== null}
          >
            Refresh
          </Button>
        </div>
        {statusError === null ? null : (
          <p className={styles.alert} role="alert">
            {statusError}
          </p>
        )}
        {status === null ? (
          statusError === null ? (
            <p className={styles.empty}>Loading language-server status…</p>
          ) : null
        ) : (
          <ServerStatus
            server={server}
            busy={busy}
            onRestart={() => void runStatusAction("restart", () => client.restart())}
            onLog={() => void openLog()}
          />
        )}
      </section>

      <section className={styles.section} aria-labelledby="lsp-warm-heading">
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle} id="lsp-warm-heading">
              Warm-up
            </h2>
            <p className={styles.sectionCopy}>
              Start the server ahead of the first query and wait for its initial work to finish.
            </p>
          </div>
        </div>
        <div className={styles.warmControls}>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Workspace</span>
            <Select
              value={rootForWarm}
              onValueChange={(next) => {
                const workspace = workspaces.find((candidate) => candidate.path === next);
                if (workspace !== undefined) setWarmRoot(workspace.path);
              }}
              disabled={workspaces.length === 0}
            >
              <SelectTrigger className={styles.selectTrigger} aria-label="Warm-up workspace">
                {warmWorkspaceLabel}
              </SelectTrigger>
              <SelectContent>
                {workspaces.map((workspace) => (
                  <SelectItem key={workspace.workspaceId} value={workspace.path}>
                    {workspace.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void runStatusAction("warm", () => client.warm(rootForWarm))}
            disabled={busy !== null || rootForWarm === "" || server === null}
          >
            {busy === "warm" ? "Warming…" : "Warm up"}
          </Button>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="lsp-servers-heading">
        <div className={styles.sectionHeader}>
          <div>
            <h2 className={styles.sectionTitle} id="lsp-servers-heading">
              Language server
            </h2>
            <p className={styles.sectionCopy}>
              Configure the command and file types available to the lsp tool. The command is
              resolved on PATH when the server first starts.
            </p>
          </div>
        </div>
        {view.settings.lsp.vtsls === undefined ? (
          <p className={styles.empty}>
            No language server is configured. Save a command to offer the lsp tool at the next host
            start.
          </p>
        ) : null}
        <div className={styles.forms}>
          <div className={styles.serverForm}>
            <div className={styles.fields}>
              <label className={styles.field} data-settings-field="lsp.vtsls.command">
                <span className={styles.fieldLabel}>Command</span>
                <Input
                  aria-label="Language server command"
                  value={draft.command}
                  placeholder="vtsls"
                  onChange={(event) => updateDraft("command", event.target.value)}
                />
              </label>
              <label className={styles.field} data-settings-field="lsp.vtsls.extensionToLanguage">
                <span className={styles.fieldLabel}>Extensions</span>
                <span className={styles.fieldHint} id="lsp-extensions-hint">
                  One extension = language ID per line
                </span>
                <Textarea
                  aria-label="Language server extensions"
                  aria-describedby="lsp-extensions-hint"
                  className={styles.codeField}
                  rows={3}
                  value={draft.extensions}
                  placeholder={".ts = typescript\n.tsx = typescriptreact"}
                  onChange={(event) => updateDraft("extensions", event.target.value)}
                />
              </label>
              <label className={styles.field} data-settings-field="lsp.vtsls.args">
                <span className={styles.fieldLabel}>Arguments</span>
                <span className={styles.fieldHint} id="lsp-arguments-hint">
                  One argument per line
                </span>
                <Textarea
                  aria-label="Language server arguments"
                  aria-describedby="lsp-arguments-hint"
                  className={styles.codeField}
                  rows={3}
                  value={draft.args}
                  placeholder={"one argument per line"}
                  onChange={(event) => updateDraft("args", event.target.value)}
                />
              </label>
              <label className={styles.field} data-settings-field="lsp.vtsls.env">
                <span className={styles.fieldLabel}>Environment</span>
                <span className={styles.fieldHint} id="lsp-environment-hint">
                  One KEY=VALUE per line
                </span>
                <Textarea
                  aria-label="Language server environment"
                  aria-describedby="lsp-environment-hint"
                  className={styles.codeField}
                  rows={3}
                  value={draft.env}
                  placeholder={"KEY=VALUE"}
                  onChange={(event) => updateDraft("env", event.target.value)}
                />
              </label>
            </div>
            <details className={styles.advanced}>
              <summary className={styles.summary}>Advanced</summary>
              <div className={styles.fields}>
                {(
                  [
                    ["maxMessageBytes", "Max message bytes"],
                    ["maxStderrBytes", "Max stderr bytes"],
                    ["maxDocumentBytes", "Max document bytes"],
                    ["shutdownTimeoutMs", "Shutdown timeout (ms)"],
                    ["killGraceMs", "Kill grace (ms)"],
                  ] as const
                ).map(([field, title]) => (
                  <label
                    className={styles.field}
                    key={field}
                    data-settings-field={`lsp.vtsls.${field}`}
                  >
                    <span className={styles.fieldLabel}>{title}</span>
                    <Input
                      aria-label={`Language server ${field}`}
                      inputMode="numeric"
                      value={draft[field]}
                      onChange={(event) => updateDraft(field, event.target.value)}
                    />
                  </label>
                ))}
              </div>
              <div className={styles.fields}>
                <label
                  className={styles.field}
                  data-settings-field="lsp.vtsls.initializationOptions"
                >
                  <span className={styles.fieldLabel}>Initialization options (JSON)</span>
                  <Textarea
                    aria-label="Language server initialization options"
                    className={styles.codeField}
                    rows={4}
                    value={draft.initializationOptions}
                    onChange={(event) => updateDraft("initializationOptions", event.target.value)}
                  />
                </label>
                <label className={styles.field} data-settings-field="lsp.vtsls.configuration">
                  <span className={styles.fieldLabel}>Configuration (JSON)</span>
                  <Textarea
                    aria-label="Language server configuration"
                    className={styles.codeField}
                    rows={4}
                    value={draft.configuration}
                    onChange={(event) => updateDraft("configuration", event.target.value)}
                  />
                </label>
              </div>
            </details>
          </div>
        </div>
        {shownDraftProblem === null ? null : (
          <p className={styles.alert} role="alert">
            {shownDraftProblem}
          </p>
        )}
        <p className={styles.note}>
          Changing the server applies at the next query or restart. Configuring the first server on
          a host that started with none offers the lsp tool after the next host start; clearing the
          command refuses the save.
        </p>
        <SettingsSave
          onSave={() => void onSave()}
          pending={saving}
          disabled={draftProblem !== null}
          error={saveError}
        />
      </section>

      {log === null ? null : (
        <section className={styles.section} aria-labelledby="lsp-log-heading">
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle} id="lsp-log-heading">
                Log
              </h2>
              <p className={styles.sectionCopy}>
                The host's bounded in-memory ring: lifecycle events, server log messages and stderr.
              </p>
            </div>
            <Button type="button" variant="outline" onClick={() => void openLog()}>
              Refresh log
            </Button>
          </div>
          {logError === null ? null : (
            <p className={styles.alert} role="alert">
              {logError}
            </p>
          )}
          <pre className={styles.log} aria-label="Language server log entries">
            {log.entries.length === 0
              ? "No log entries."
              : log.entries.map(formatLogEntry).join("\n")}
          </pre>
        </section>
      )}
    </div>
  );
}
