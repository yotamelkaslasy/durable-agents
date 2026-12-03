import {
  Outlet,
  useLoaderData,
  useLocation,
  useMatch,
  type LoaderFunctionArgs,
} from "react-router";

import { useClient } from "../../client.tsx";
import { AppFrame, type AppFrameRightbarState } from "../../components/layout/app-frame.tsx";
import { HostHealthBanner } from "../../components/layout/host-health-banner.tsx";
import { AppSidebar } from "../../components/layout/app-sidebar.tsx";
import { DocumentTitle } from "../../components/layout/document-title.tsx";
import { RightRail } from "../../components/layout/right-rail.tsx";
import {
  persistRailWidth,
  railFirstPaintFromCookieHeader,
  readRailOpenHint,
  readRailWidth,
  type RailFirstPaint,
} from "../../components/layout/right-rail-tabs.ts";
import {
  readSidebarOpenHint,
  readSidebarWidthHint,
  sidebarFirstPaintFromCookieHeader,
  type SidebarFirstPaint,
} from "../../components/layout/sidebar-first-paint.ts";
import { SiteHeader } from "../../components/layout/site-header.tsx";
import {
  SidebarInset,
  clampSidebarWidth,
  parseSidebarWidth,
} from "../../components/layout/sidebar.tsx";
import {
  readTreeFirstPaint,
  treeFirstPaintFromCookieHeader,
  type TreeFirstPaint,
} from "../../components/layout/tree-first-paint.ts";
import { ConversationSeat } from "../../features/ai/conversation.tsx";
import { SessionChromeProvider, useSessionChrome } from "../../features/ai/ui/session-chrome.tsx";
import { cn } from "../../lib/cn.ts";
import styles from "./route.module.css";

/**
 * The dashboard's first-paint tail: the frame's cookie preferences — the right column's open hint
 * and dragged width plus the sidebar's open state and dragged width — and the sidebar tree's
 * preferences (closed folders, archived filter and view options) are read here so the server
 * render and the client's first render start from one serialized value. A render-time read
 * cannot do this:
 * the server cannot see `document.cookie` or `localStorage`, so the two renders disagreed
 * whenever a preference differed from its default (and React's hydration recovery dropped the
 * inline anti-flash attributes). On a client-side navigation the loader runs in the browser and
 * reads the same cookies from the document. The rail still owns the per-session opening and the
 * tree its plain component state after mount; these props are initial state only.
 */
interface DashboardFirstPaint {
  readonly rail: RailFirstPaint;
  readonly sidebar: SidebarFirstPaint;
  readonly tree: TreeFirstPaint;
}

export function loader({ request }: LoaderFunctionArgs): DashboardFirstPaint {
  if (typeof document === "undefined") {
    const cookieHeader = request.headers.get("Cookie");
    return {
      rail: railFirstPaintFromCookieHeader(cookieHeader),
      sidebar: sidebarFirstPaintFromCookieHeader(cookieHeader),
      tree: treeFirstPaintFromCookieHeader(cookieHeader),
    };
  }
  // A client navigation cannot read the forbidden `Cookie` request header; the document's own
  // cookie jar is the same jar the writers update.
  return {
    rail: { open: readRailOpenHint(), width: readRailWidth() },
    sidebar: { open: readSidebarOpenHint(), width: readSidebarWidthHint() },
    tree: readTreeFirstPaint(),
  };
}

export function DashboardLayout() {
  const { pathname } = useLocation();
  const { health, recoverHost } = useClient();
  const sessionMatch = useMatch("/dashboard/chat/:sessionId");
  const sessionId = sessionMatch?.params.sessionId;
  const chat = pathname.startsWith("/dashboard/chat");
  const firstPaint = useLoaderData<typeof loader>();
  const width = resolvedSidebarWidth(firstPaint.sidebar.width);
  const rightbar =
    sessionId === undefined
      ? undefined
      : (frame: AppFrameRightbarState) => <RightRailSeat sessionId={sessionId} frame={frame} />;

  return (
    <ConversationSeat>
      <SessionChromeProvider>
        <AppFrame
          defaultSidebarOpen={firstPaint.sidebar.open}
          defaultSidebarWidth={width}
          defaultRightbarOpen={
            sessionId !== undefined && firstPaint.rail.open.sessionId === sessionId
              ? firstPaint.rail.open.open
              : false
          }
          {...(firstPaint.rail.width === null
            ? {}
            : { defaultRightbarWidth: firstPaint.rail.width })}
          onRightbarWidthChange={persistRailWidth}
          {...(rightbar === undefined ? {} : { rightbar })}
          sidebar={
            <AppSidebar
              variant="inset"
              className={styles.sidebarSlot}
              firstPaint={firstPaint.tree}
            />
          }
          center={
            <SidebarInset>
              <HostHealthBanner health={health} onRecover={recoverHost} />
              <SiteHeader />
              <section
                className={cn(
                  styles.dashboardMain,
                  chat ? styles.mainChat : styles.scrollerOverflow,
                )}
              >
                <Outlet />
              </section>
            </SidebarInset>
          }
        />
        <DocumentTitle />
      </SessionChromeProvider>
    </ConversationSeat>
  );
}

/**
 * The loader's whole-px width through the sidebar's own clamp, or the frame's 280px default when
 * the reader never dragged the handle.
 */
function resolvedSidebarWidth(width: number | null): number {
  const stored = width === null ? null : `${width}px`;
  return parseSidebarWidth(clampSidebarWidth(stored))?.px ?? 280;
}

/**
 * The rail seat's facts come from the chrome the chat page publishes; before that publish (and
 * while a switch still shows the previous session's value) the rail renders its absent states.
 */
function RightRailSeat({
  sessionId,
  frame,
}: {
  readonly sessionId: string;
  readonly frame: AppFrameRightbarState;
}) {
  const { chrome } = useSessionChrome();
  return <RightRail sessionId={sessionId} frame={frame} chrome={chrome} />;
}
export default DashboardLayout;
