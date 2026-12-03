import { useId, useState } from "react";
import {
  isSandboxMode,
  SANDBOX_MODES,
  type SandboxMode,
  type SettingsPatch,
} from "@durable-agents/contracts";
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@durable-agents/ui-primitives";

import { ConfirmationDialog } from "../../../components/confirmation-dialog.tsx";
import { errorMessage } from "../../../lib/error-message.ts";
import { useSettings, useSettingsView } from "../settings-provider.tsx";
import { SettingsPageHeader } from "./settings-page-header.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsSave } from "./settings-save.tsx";
import page from "./settings-page.module.css";

const MODE_LABELS: Readonly<Record<SandboxMode, string>> = {
  "read-only": "Read-only",
  "workspace-write": "Workspace write",
  "danger-full-access": "Danger full access",
};

const ROOTS_LABEL = "Extra writable directories";
const ROOT_PROBLEM = "Use an absolute path.";
const ROOT_DUPLICATE = "That directory is already listed.";

const PAGE_NOTE =
  "The mode is the standing boundary. read-only makes the extra roots inert. If a listed directory later disappears, the next host start refuses until the entry is edited out; a host that refuses to open cannot serve this page, so stop the host and remove the entry in settings.json.";

/** A wider mode sits later in `SANDBOX_MODES`; only a strictly wider one is confirmed. */
function widens(from: SandboxMode, to: SandboxMode): boolean {
  return SANDBOX_MODES.indexOf(to) > SANDBOX_MODES.indexOf(from);
}

/** The roots are a set: the host canonicalises and the order carries no meaning. */
function sameRoots(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((root) => right.includes(root));
}

function rootProblem(root: string, roots: readonly string[]): string | null {
  if (!root.startsWith("/")) return ROOT_PROBLEM;
  return roots.includes(root) ? ROOT_DUPLICATE : null;
}

/**
 * Sandbox: the extra writable directories and, last, the standing file-effect mode.
 *
 * Save sends only what differs from the stored view, so a roots-only Save carries no
 * mode and is not fenced by an open terminal. A Save that moves to a strictly wider
 * mode waits for the confirmation; declining returns the select to the stored mode and
 * leaves the roots draft alone. The page checks shape only: the host canonicalises the
 * roots, owns existence, and its refusal is shown verbatim.
 */
export function SandboxSettingsPage() {
  const view = useSettingsView();
  const { save } = useSettings();
  const { sandbox } = view.settings;
  const [mode, setMode] = useState<SandboxMode>(sandbox.defaultMode);
  const [roots, setRoots] = useState<readonly string[]>(sandbox.additionalWritableRoots);
  const [newRoot, setNewRoot] = useState("");
  const [rootError, setRootError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const rootErrorId = useId();

  const modeChanged = mode !== sandbox.defaultMode;
  const rootsChanged = !sameRoots(roots, sandbox.additionalWritableRoots);

  function addRoot() {
    const problem = rootProblem(newRoot, roots);
    setRootError(problem);
    if (problem !== null) return;
    setRoots([...roots, newRoot]);
    setNewRoot("");
  }

  async function send() {
    const patch: NonNullable<SettingsPatch["sandbox"]> = {
      ...(rootsChanged ? { additionalWritableRoots: [...roots] } : {}),
      ...(modeChanged ? { defaultMode: mode } : {}),
    };
    setSaveError(null);
    setPending(true);
    try {
      const saved = await save({ sandbox: patch });
      // The host canonicalises the roots: repaint the draft from what it stored.
      setRoots(saved.settings.sandbox.additionalWritableRoots);
      setMode(saved.settings.sandbox.defaultMode);
    } catch (cause) {
      setSaveError(errorMessage(cause, "Could not save settings"));
    } finally {
      setPending(false);
    }
  }

  function onSave() {
    if (pending || (!modeChanged && !rootsChanged)) return;
    if (widens(sandbox.defaultMode, mode)) {
      setConfirming(true);
      return;
    }
    void send();
  }

  return (
    <div className={page.page}>
      <SettingsPageHeader title="Sandbox" path={view.path} note={PAGE_NOTE} />
      <div className={page.form}>
        <div className={page.rows}>
          <SettingsRow
            field="sandbox.additionalWritableRoots"
            label={ROOTS_LABEL}
            hint="Absolute, existing directories. The host canonicalises them at Save; a missing, relative or data-directory entry refuses the whole Save and names its index."
          >
            <div className={page.list} role="group" aria-label={ROOTS_LABEL}>
              <ul className={page.entries}>
                {roots.map((root) => (
                  <li className={page.entry} key={root}>
                    <span>{root}</span>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      aria-label={`Remove ${root}`}
                      onClick={() => setRoots(roots.filter((other) => other !== root))}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              <div className={page.listAdd}>
                <Input
                  aria-label={`New ${ROOTS_LABEL} entry`}
                  value={newRoot}
                  aria-invalid={rootError !== null}
                  aria-describedby={rootError === null ? undefined : rootErrorId}
                  onChange={(event) => {
                    setNewRoot(event.target.value);
                    setRootError(null);
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Add ${ROOTS_LABEL} entry`}
                  onClick={addRoot}
                >
                  Add
                </Button>
              </div>
              {rootError === null ? null : (
                <span className={page.fieldError} id={rootErrorId}>
                  {rootError}
                </span>
              )}
            </div>
          </SettingsRow>
          <SettingsRow
            field="sandbox.defaultMode"
            label="Default mode"
            hint="Applies at the next command or terminal spawn; a change is refused while a terminal is open, and a widening asks for confirmation. If the host refuses the Save, close your terminals and Save again; a mode change already in progress and a document changed on disk are refused the same way."
          >
            <Select
              value={mode}
              onValueChange={(next) => {
                if (isSandboxMode(next)) setMode(next);
              }}
            >
              <SelectTrigger aria-label="Default mode">{MODE_LABELS[mode]}</SelectTrigger>
              <SelectContent>
                {SANDBOX_MODES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {MODE_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        </div>
        <SettingsSave onSave={onSave} pending={pending} error={saveError} />
      </div>
      <ConfirmationDialog
        open={confirming}
        onOpenChange={(open) => {
          if (open) return;
          // Declined: only the mode returns to the stored value.
          setConfirming(false);
          setMode(sandbox.defaultMode);
        }}
        title="Widen the sandbox mode?"
        description="Every future command and every file write may touch anything on this machine. Continue?"
        confirmLabel="Widen"
        cancelLabel="Keep the current mode"
        destructive={false}
        onConfirm={() => {
          setConfirming(false);
          void send();
        }}
      />
    </div>
  );
}
