import { useEffect, useRef } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { Button, IconCloseRegular } from "@durable-agents/ui-primitives";
import { ScheduleCatalog } from "../../../features/schedules/ui/schedule-catalog.tsx";
import styles from "./route.module.css";
export default function ScheduleRoute() {
  const { pathname, search } = useLocation();
  const selected = pathname.replace(/\/$/, "") !== "/dashboard/schedule";
  const opener = useRef<HTMLElement | null>(null);
  const previous = useRef(selected);
  const close = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (selected && !previous.current)
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!selected && previous.current) {
      const target = opener.current;
      if (target?.isConnected) target.focus();
      else document.getElementById("schedule-heading")?.focus();
    }
    if (selected) close.current?.focus();
    previous.current = selected;
  }, [selected]);
  return (
    <div className={styles.viewport}>
      <div className={styles.layout} data-selected={selected ? "true" : "false"}>
        <div className={styles.catalog}>
          <ScheduleCatalog />
        </div>
        <section className={styles.detail} aria-label="Schedule pane" hidden={!selected}>
          {selected ? (
            <header className={styles.paneChrome}>
              <h1 className={styles.mobileHeading}>Schedule</h1>
              <Button
                variant="ghost"
                size="icon-sm"
                role="link"
                aria-label="Close pane"
                render={<Link ref={close} to={"/dashboard/schedule" + search} />}
              >
                <IconCloseRegular aria-hidden="true" />
              </Button>
            </header>
          ) : null}
          <div className={styles.paneBody}>
            <Outlet />
          </div>
        </section>
      </div>
    </div>
  );
}
