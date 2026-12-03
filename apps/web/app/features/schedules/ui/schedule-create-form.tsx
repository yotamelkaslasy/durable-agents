import { useId } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  Textarea,
} from "@durable-agents/ui-primitives";
import { useClient } from "../../../client.tsx";
import { useScheduleCreation } from "../use-schedule-creation.ts";
import { ScheduleChoiceField } from "./schedule-choice-field.tsx";
import { ScheduleTimingFields } from "./schedule-timing-fields.tsx";
import styles from "./schedule-editor.module.css";

export function ScheduleCreateForm() {
  const id = useId();
  const client = useClient();
  const creation = useScheduleCreation();
  const { draft, attempt } = creation.record;
  const frozen = attempt !== null;
  const disabled = !creation.hasHydrated || creation.corrupt || frozen || creation.busy;
  const sessions = client.sessions.filter(
    (session) => !client.archivedSessionIds.includes(session.id),
  );
  const selectedMissing =
    draft.targetKind === "session"
      ? !!draft.sessionId && !sessions.some((session) => session.id === draft.sessionId)
      : !!draft.workspaceId &&
        !client.workspaces.some((workspace) => workspace.workspaceId === draft.workspaceId);
  return (
    <section className={styles.editor} aria-labelledby="schedule-create-heading">
      <header className={styles.header}>
        <h2 id="schedule-create-heading" tabIndex={-1}>
          New schedule
        </h2>
        <p className={styles.subtitle}>
          Define an instruction, choose where it goes, and set when it runs.
        </p>
      </header>
      <div className={styles.notices}>
        <p className={styles.notice}>
          This draft uses tab-local sessionStorage. Reloading this same tab can recover it; closing
          the tab may lose the draft and recovery information.
        </p>
        {!creation.hasHydrated && <p role="status">Recovering saved draft…</p>}
        {!creation.ready && (
          <Alert role="status">
            <AlertDescription>
              Host schedule and directory facts must be current before submission.
            </AlertDescription>
          </Alert>
        )}
        {creation.storageError && (
          <Alert variant="destructive">
            <AlertDescription>
              Local storage: {creation.storageError} Submission is blocked until checked persistence
              succeeds. You can copy your draft below or discard it.
            </AlertDescription>
          </Alert>
        )}
        {creation.storageError && !creation.corrupt && (
          <Field>
            <FieldLabel htmlFor={`${id}-copy`}>Local draft for copying</FieldLabel>
            <Textarea
              id={`${id}-copy`}
              className={styles.copyDraft}
              readOnly
              value={JSON.stringify(creation.record, null, 2)}
            />
          </Field>
        )}
        {creation.message && (
          <Alert role="status">
            <AlertDescription>{creation.message}</AlertDescription>
          </Alert>
        )}
        {frozen && (
          <Alert role="status">
            <AlertDescription>
              Frozen creation attempt {attempt.input.requestId}. The outcome may be unknown. Retry
              always uses these exact values and this identity; editing is locked.
            </AlertDescription>
          </Alert>
        )}
        {selectedMissing && client.directoryCurrent && (
          <Alert variant="destructive">
            <AlertDescription>
              The selected destination is unavailable. It has not been replaced.
            </AlertDescription>
          </Alert>
        )}
      </div>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void creation.submit();
        }}
      >
        <div className={styles.sections}>
          <FieldSet disabled={disabled} className={styles.section}>
            <FieldLegend>Content</FieldLegend>
            <FieldDescription>
              Give this schedule a name and the instruction to deliver.
            </FieldDescription>
            <Field>
              <FieldLabel htmlFor={`${id}-title`}>Title</FieldLabel>
              <Input
                id={`${id}-title`}
                required
                maxLength={120}
                placeholder="Name your schedule"
                value={draft.title}
                onChange={(event) => creation.edit({ ...draft, title: event.currentTarget.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-prompt`}>Instruction</FieldLabel>
              <Textarea
                id={`${id}-prompt`}
                className={styles.instruction}
                required
                maxLength={4000}
                placeholder="What should the agent do?"
                value={draft.prompt}
                onChange={(event) => creation.edit({ ...draft, prompt: event.currentTarget.value })}
              />
            </Field>
          </FieldSet>
          <FieldSet disabled={disabled} className={styles.section}>
            <FieldLegend>Destination</FieldLegend>
            <FieldDescription>
              Choose a destination explicitly. No session or workspace is selected for you.
            </FieldDescription>
            <ScheduleChoiceField
              label="Delivery target"
              value={draft.targetKind}
              placeholder="Choose a target kind"
              required
              disabled={disabled}
              options={[
                { value: "session", label: "Existing session" },
                { value: "new_once", label: "Create one session and reuse it" },
                { value: "new", label: "Create a new session each run" },
              ]}
              onChange={(targetKind) => creation.edit({ ...draft, targetKind })}
            />
            {draft.targetKind === "session" && (
              <ScheduleChoiceField
                label="Target session"
                value={draft.sessionId}
                placeholder="Choose a session"
                required
                disabled={disabled}
                options={[
                  ...(selectedMissing
                    ? [{ value: draft.sessionId, label: `Unavailable: ${draft.sessionId}` }]
                    : []),
                  ...sessions.map((session) => ({
                    value: session.id,
                    label: session.title ?? session.id,
                  })),
                ]}
                onChange={(sessionId) => creation.edit({ ...draft, sessionId })}
              />
            )}
            {(draft.targetKind === "new_once" || draft.targetKind === "new") && (
              <ScheduleChoiceField
                label="Target workspace"
                value={draft.workspaceId}
                placeholder="Choose a workspace"
                required
                disabled={disabled}
                options={[
                  ...(selectedMissing
                    ? [{ value: draft.workspaceId, label: `Unavailable: ${draft.workspaceId}` }]
                    : []),
                  ...client.workspaces.map((workspace) => ({
                    value: workspace.workspaceId,
                    label: workspace.title || workspace.path,
                  })),
                ]}
                onChange={(workspaceId) => creation.edit({ ...draft, workspaceId })}
              />
            )}
          </FieldSet>
          <ScheduleTimingFields
            value={draft.timing}
            disabled={disabled}
            onChange={(timing) => creation.edit({ ...draft, timing })}
          />
        </div>
        <footer className={styles.footer}>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="ghost"
              disabled={!creation.hasHydrated}
              onClick={creation.discard}
            >
              Discard local draft
            </Button>
            <div className={styles.primaryActions}>
              {!frozen && (
                <Button type="submit" disabled={disabled || !creation.ready || selectedMissing}>
                  Create schedule
                </Button>
              )}
              {frozen && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={creation.busy || !creation.ready || creation.corrupt}
                    onClick={() => {
                      void creation.reconcile();
                    }}
                  >
                    Check creation outcome
                  </Button>
                  <Button
                    type="button"
                    disabled={creation.busy || !creation.ready || creation.corrupt}
                    onClick={() => {
                      void creation.submit();
                    }}
                  >
                    Retry frozen creation
                  </Button>
                </>
              )}
            </div>
          </div>
          <p className={styles.notice}>
            Discarding clears local recovery only. It does not cancel a creation the host may
            already have accepted.
          </p>
        </footer>
      </form>
    </section>
  );
}
