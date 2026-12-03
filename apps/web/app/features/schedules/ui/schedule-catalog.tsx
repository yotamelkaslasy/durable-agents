import { Link, NavLink, useSearchParams } from "react-router";
import {
  Alert,
  AlertDescription,
  cn,
  Badge,
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  IconClockRegular,
  IconCloseRegular,
  IconPlusMedium,
  IconSearchRegular,
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  SegmentedControl,
  Skeleton,
} from "@durable-agents/ui-primitives";
import { useClient } from "../../../client.tsx";
import {
  catalogSchedules,
  scheduleTarget,
  scheduleTimingLabel,
  type ScheduleFilter,
} from "../schedule-catalog-model.ts";
import { scheduleStateLabel, scheduleDeliveryLabel } from "../../ai/ui/schedule-list-model.ts";
import styles from "./schedule-page.module.css";

const filters: readonly { value: ScheduleFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "ended", label: "Ended" },
];

export function ScheduleCatalog() {
  const client = useClient();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const raw = params.get("status");
  const status = raw === "active" || raw === "paused" || raw === "ended" ? raw : "all";
  const tasks = catalogSchedules(
    client.schedules,
    query,
    status,
    client.sessions,
    client.workspaces,
  );
  function update(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  const suffix = params.size ? "?" + params.toString() : "";
  return (
    <section className={styles.page} aria-label="Schedule catalog">
      <div className={styles.content}>
        <header className={styles.heading}>
          <div className={styles.headingCopy}>
            <h1 id="schedule-heading" tabIndex={-1}>
              Schedule
            </h1>
            <p>Scheduled follow-ups, across all your sessions.</p>
          </div>
          <Button
            size="sm"
            role="link"
            render={<Link data-schedule-opener="new" to={"new" + suffix} />}
          >
            <IconPlusMedium aria-hidden="true" />
            New schedule
          </Button>
        </header>

        <div className={styles.filters}>
          <SegmentedControl
            options={filters}
            value={status}
            onValueChange={(value) => update("status", value)}
            aria-label="Schedule status"
          />
        </div>
        <div className={styles.searchTools}>
          <InputGroup>
            <InputGroupAddon>
              <IconSearchRegular aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Search schedules"
              placeholder="Search schedules…"
              value={query}
              onChange={(event) => update("q", event.target.value)}
            />
            {query ? (
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Clear schedule search"
                  onClick={() => update("q", "")}
                >
                  <IconCloseRegular aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>
            ) : null}
          </InputGroup>
          {client.schedulesListed ? (
            <span className={styles.resultCount}>
              {tasks.length} {tasks.length === 1 ? "schedule" : "schedules"}
            </span>
          ) : null}
        </div>

        {!client.schedulesListed ? (
          client.connection === "failed" || client.connectionFailure != null ? (
            <Alert variant="destructive">
              <AlertDescription>
                Schedules could not be loaded.{" "}
                {client.connectionFailure?.message ?? "The connection failed."} Reload the page to
                reconnect.
              </AlertDescription>
            </Alert>
          ) : client.health && client.health.kind !== "ready" ? (
            <Alert variant="destructive">
              <AlertDescription>
                Schedules are unavailable while the host is {client.health.kind}. Check the host
                health notice before trying again.
              </AlertDescription>
            </Alert>
          ) : client.connection === "disconnected" ? (
            <Alert role="status">
              <AlertDescription>Host disconnected. Schedules have not loaded.</AlertDescription>
            </Alert>
          ) : (
            <div className={styles.loading} role="status">
              <p>Loading schedules…</p>
              {[0, 1, 2].map((row) => (
                <Skeleton key={row} className={styles.skeletonRow} />
              ))}
            </div>
          )
        ) : (
          <>
            {!client.schedulesCurrent ? (
              <Alert role="status">
                <AlertDescription>
                  {client.connection === "connected"
                    ? "Refreshing schedules."
                    : "Host disconnected."}{" "}
                  Showing last known schedules; actions are unavailable.
                </AlertDescription>
              </Alert>
            ) : null}
            {client.schedules.length === 0 ? (
              <Empty className={styles.empty}>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <IconClockRegular aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>
                    {client.schedulesCurrent
                      ? "No schedules yet"
                      : "The last known catalog was empty"}
                  </EmptyTitle>
                  <EmptyDescription>
                    {client.schedulesCurrent
                      ? "Create your first schedule to send an instruction at the right time, to the session you choose."
                      : "Current schedules are unavailable. Reconnect to see the latest catalog."}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : tasks.length === 0 ? (
              <Empty className={styles.empty}>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <IconSearchRegular aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>No schedules match your search and status filter.</EmptyTitle>
                  <EmptyDescription>
                    Try another search or choose a different status.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ul className={styles.list} aria-label="Scheduled tasks">
                {tasks.map((task) => {
                  const target = scheduleTarget(
                    task,
                    client.sessions,
                    client.workspaces,
                    client.directoryCurrent,
                  );
                  return (
                    <li key={task.id}>
                      <NavLink
                        data-schedule-opener={task.id}
                        to={encodeURIComponent(task.id) + suffix}
                        className={cn(styles.row)}
                        aria-label={task.title}
                      >
                        <span className={styles.rowGlyph}>
                          <IconClockRegular aria-hidden="true" />
                        </span>
                        <span className={styles.rowContent}>
                          <span className={styles.rowHeading}>
                            <span className={styles.rowTitle}>{task.title}</span>
                            <Badge
                              variant={
                                task.status === "active"
                                  ? "success"
                                  : task.status === "paused"
                                    ? "secondary"
                                    : "outline"
                              }
                            >
                              {task.status}
                            </Badge>
                          </span>
                          <span className={styles.rowRule}>{scheduleTimingLabel(task.record)}</span>
                          <span className={styles.rowTarget}>{target.label}</span>
                          <span className={styles.rowReceipt}>{scheduleDeliveryLabel(task)}</span>
                        </span>
                        <span className={styles.rowOccurrence}>{scheduleStateLabel(task)}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </section>
  );
}
