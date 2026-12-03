import { useRef, useState } from "react";
import { Link } from "react-router";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Separator,
  Skeleton,
} from "@durable-agents/ui-primitives";
import { useClient } from "../../../client.tsx";
import { ConfirmationDialog } from "../../../components/confirmation-dialog.tsx";
import { errorMessage } from "../../../lib/error-message.ts";
import { scheduleTarget, scheduleTimingLabel } from "../schedule-catalog-model.ts";
import { scheduleStateLabel, scheduleDeliveryLabel } from "../../ai/ui/schedule-list-model.ts";
import styles from "./schedule-details.module.css";
export function ScheduleDetails({ taskId }: { readonly taskId: string }) {
  const client = useClient();
  const task = client.schedules.find((row) => row.id === taskId);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  async function act(kind: "run" | "delete") {
    if (
      pending.current ||
      !client.schedulesCurrent ||
      !task ||
      (kind === "run" && task.status !== "active")
    )
      return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      if (kind === "run") await client.runNowSchedule(task.id);
      else await client.removeSchedule(task.id);
    } catch (cause) {
      setError(
        `${errorMessage(cause, "Schedule request did not return a confirmed result")}. If the connection was interrupted, the outcome is unknown: check the refreshed schedule before retrying. Repeating Run now may admit another delivery.`,
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  if (!client.schedulesListed)
    return (
      <div className={styles.pane} role="status" aria-label="Loading schedule">
        <p>Loading schedule…</p>
        <Skeleton className={styles.loadingTitle} />
        <Skeleton className={styles.loadingInstruction} />
      </div>
    );
  if (!task)
    return (
      <Empty role="status">
        <EmptyHeader>
          <EmptyTitle>
            {client.schedulesCurrent ? "Schedule unavailable" : "Refreshing schedules"}
          </EmptyTitle>
          <EmptyDescription>
            {client.schedulesCurrent
              ? "This schedule is unavailable. It may have been deleted."
              : "Refreshing schedules. This task is not in the last known list."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  const target = scheduleTarget(task, client.sessions, client.workspaces, client.directoryCurrent);
  return (
    <article className={styles.pane} aria-busy={busy}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <h2 className={styles.title}>{task.title}</h2>
          <Badge variant={task.status === "active" ? "secondary" : "outline"}>{task.status}</Badge>
        </div>
        <p className={styles.taskId}>
          Task id · <code>{task.id}</code>
        </p>
      </header>
      {!client.schedulesCurrent ? (
        <Alert role="status">
          <AlertDescription>
            Showing last known schedule. Actions are unavailable until refreshed.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className={styles.actions} role="group" aria-label="Schedule actions">
        <Button
          size="sm"
          type="button"
          disabled={!client.schedulesCurrent || busy || task.status !== "active"}
          onClick={() => void act("run")}
        >
          Run now
        </Button>
        <ConfirmationDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="Delete schedule?"
          description="This removes the scheduled task. Delivered messages and target sessions remain."
          confirmLabel="Delete schedule"
          trigger={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!client.schedulesCurrent || busy}
            >
              Delete
            </Button>
          }
          isPending={busy}
          isValid={client.schedulesCurrent}
          onConfirm={() => {
            setConfirmOpen(false);
            void act("delete");
          }}
        />
      </div>
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Schedule request not confirmed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <section className={styles.section} aria-label="Instruction">
        <h3 className={styles.sectionTitle}>Instruction</h3>
        <Card size="sm">
          <CardContent>
            <p className={styles.instruction}>{task.prompt}</p>
          </CardContent>
        </Card>
      </section>
      <dl className={styles.metadata}>
        <div className={styles.metadataRow}>
          <dt>Schedule</dt>
          <dd>{scheduleStateLabel(task)}</dd>
        </div>
        <div className={styles.metadataRow}>
          <dt>Timing</dt>
          <dd className={styles.instruction}>{scheduleTimingLabel(task.record)}</dd>
        </div>
        <div className={styles.metadataRow}>
          <dt>Target</dt>
          <dd>
            <p>{target.label}</p>
            {target.available === false ? (
              <p className={styles.muted}>Target unavailable</p>
            ) : target.available === undefined ? (
              <p className={styles.muted}>Loading target directory…</p>
            ) : null}
            {target.available && target.sessionId ? (
              <Button
                role="link"
                variant="link"
                size="sm"
                render={<Link to={"/dashboard/chat/" + encodeURIComponent(target.sessionId)} />}
              >
                Open target session
              </Button>
            ) : null}
          </dd>
        </div>
      </dl>
      <Separator />
      <section className={styles.section} aria-label="Delivery receipts">
        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionTitle}>Delivery receipts</h3>
          <p className={styles.muted}>
            Receipts confirm inbox admission, not successful model work.
          </p>
          <p className={styles.summary}>{scheduleDeliveryLabel(task)}</p>
        </div>
        {task.deliveries.length ? (
          <ol className={styles.receipts}>
            {task.deliveries.slice(-20).map((receipt) => (
              <li className={styles.receipt} key={receipt.messageId + receipt.occurrenceAt}>
                <div className={styles.receiptHeader}>
                  <time dateTime={receipt.deliveredAt}>{receipt.deliveredAt}</time>
                  <Badge variant="outline">{receipt.admitted}</Badge>
                </div>
                <dl className={styles.receiptFacts}>
                  <div className={styles.metadataRow}>
                    <dt>Session</dt>
                    <dd>
                      <code>{receipt.sessionId}</code>
                    </dd>
                  </div>
                  <div className={styles.metadataRow}>
                    <dt>Occurrence</dt>
                    <dd>
                      <time dateTime={receipt.occurrenceAt}>{receipt.occurrenceAt}</time>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ol>
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No delivery receipts.</EmptyTitle>
              <EmptyDescription>Inbox admissions will appear here after delivery.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>
    </article>
  );
}
