import { useEffect } from "react";
import { useLocation } from "react-router";

import { sessionHeading } from "../../features/ai/ui/session-label.ts";
import { useOpenSession } from "./session-title.ts";
import { browserTabTitle } from "./tab-title.ts";

/**
 * The document title: the rail's attention marks ahead of the open session's heading,
 * with the app name last. The caption is the session title only; composer drafts stay
 * out of the tab (a title lands in browser history and synced tab lists).
 */
export function DocumentTitle() {
  const { sessionId, title, attention } = useOpenSession();
  const { pathname } = useLocation();
  const schedule =
    pathname === "/dashboard/schedule" || pathname.startsWith("/dashboard/schedule/");
  const { unread, needsInput, working } = attention;

  useEffect(() => {
    const heading = schedule
      ? "Schedule"
      : sessionId === undefined
        ? undefined
        : sessionHeading(sessionId, title);
    document.title = browserTabTitle(heading, { unread, needsInput, working });
  }, [schedule, sessionId, title, unread, needsInput, working]);

  return null;
}
