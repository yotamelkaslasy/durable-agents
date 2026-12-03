import { Button, IconPanelLeftRegular, Separator } from "@durable-agents/ui-primitives";
import { useLocation, useMatch } from "react-router";

import { ConversationTabs } from "@durable-agents/client-conversation";

import { ChatHeaderTitle } from "../../features/ai/ui/chat-header-title.tsx";
import { cn } from "../../lib/cn.ts";
import { useAppFrameRightbar } from "./app-frame.tsx";
import { ExpandRailButton } from "./expand-rail-button.tsx";
import { useOpenSession } from "./session-title.ts";
import { useSidebar } from "./sidebar.tsx";
import styles from "./site-header.module.css";

export function SiteHeader() {
  const { toggleSidebar } = useSidebar();
  const { pathname } = useLocation();
  const sessionMatch = useMatch("/dashboard/chat/:sessionId");
  const { title, blank, workspace, checkout, git, gitError, jobs, onStopJob, onReadJobOutput } =
    useOpenSession();
  const rightbar = useAppFrameRightbar();
  const isChatRoute = pathname.startsWith("/dashboard/chat");
  // The rail exists only for a session: the dashboard layout passes its seat on that route, so
  // the reopen control is shown on exactly the routes that have one.
  const hasRail = isChatRoute && sessionMatch?.params.sessionId !== undefined;
  // The view strip is a transcript choice, so it appears only once the composer is docked on a
  // session that has started (upstream's `hideChrome: blank`): a centered hero — the New Session
  // blank state or a brand-new session before its first turn — has no transcript to switch, and
  // no published chrome yet means the phase is still unknown, not a started conversation.
  const showConversationTabs = hasRail && blank === false;

  return (
    <header className={cn(styles.header, isChatRoute ? styles.h12 : styles.headerDefault)}>
      <div className={styles.headerInner}>
        <div className={styles.headerLeft}>
          <Button
            className={cn(
              styles.sidebarTrigger,
              isChatRoute ? styles.sidebarTriggerChat : styles.sidebarTriggerDefault,
            )}
            variant="ghost"
            size="icon"
            aria-label="Toggle sidebar"
            aria-keyshortcuts="Control+B Meta+B"
            onClick={toggleSidebar}
          >
            <IconPanelLeftRegular className={styles.size4} />
          </Button>
          {isChatRoute ? (
            <div className={styles.titleRow}>
              <Separator orientation="vertical" className={styles.headerSeparator} />
              <ChatHeaderTitle
                sessionId={sessionMatch?.params.sessionId}
                title={title}
                workspace={workspace}
                checkout={checkout}
                git={git}
                gitError={gitError}
                jobs={jobs}
                onStopJob={onStopJob}
                onReadJobOutput={onReadJobOutput}
              />
            </div>
          ) : null}
        </div>
        <div className={styles.headerActions} data-header-right="">
          {/* The rail's reopen control, shown only while the rail is collapsed: an open rail
              carries its own close. The reference also puts the org switcher here; this product
              has one local user and no organization, so the control is the area's only seat. */}
          {hasRail && rightbar !== null && !rightbar.requested ? (
            <ExpandRailButton onExpand={rightbar.openPanel} />
          ) : null}
        </div>
      </div>
      {/* The chat surface's view strip: the reference stacks it under the title row as
          the second child of the header column, which is what gives the chat header
          its 8px gap + 23px tab band. */}
      {showConversationTabs ? <ConversationTabs /> : null}
    </header>
  );
}
