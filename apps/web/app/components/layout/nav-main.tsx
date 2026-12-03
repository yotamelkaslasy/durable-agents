import { NavLink, useLocation } from "react-router";
import { IconClockRegular, IconSettingsRegular } from "@durable-agents/ui-primitives";

import { ChatSessionList } from "../../features/ai/ui/chat-session-list.tsx";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "./sidebar.tsx";
import styles from "./nav-main.module.css";
import type { TreeFirstPaint } from "./tree-first-paint.ts";

/** The sidebar's content seat: the session tree, with the Settings row above the tree's header. */
export interface NavMainProps {
  /** The dashboard loader's tree first-paint values; absent keeps the defaults. */
  readonly firstPaint?: TreeFirstPaint;
}

/**
 * The rail's tree and its one Settings entry.
 *
 * Settings is one `NavLink` to the hub, seeded into `ChatSessionList` as its
 * `topRow` so it keeps the tree's own order: after New Session, before the
 * Workspaces header. The link is never an accordion: the hub owns the section
 * list, and a nested `/dashboard/settings/...` path still marks the row active.
 */
export function NavMain({ firstPaint }: NavMainProps = {}) {
  const { pathname } = useLocation();
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const settingsActive = pathname.startsWith("/dashboard/settings");

  const topRow = (
    <SidebarMenu className={styles.settingsMenu}>
      <SidebarMenuItem className={styles.settingsItem}>
        <SidebarMenuButton
          tooltip="Schedule"
          render={<NavLink to="/dashboard/schedule" />}
          isActive={pathname.startsWith("/dashboard/schedule")}
          className={styles.settingsRow}
          aria-label="Schedule"
        >
          <IconClockRegular className={styles.glyph} />
          {collapsed ? null : <span className={styles.settingsLabel}>Schedule</span>}
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem className={styles.settingsItem}>
        <SidebarMenuButton
          tooltip="Settings"
          render={<NavLink to="/dashboard/settings" />}
          isActive={settingsActive}
          className={styles.settingsRow}
          aria-label="Settings"
        >
          <IconSettingsRegular className={styles.glyph} />
          {collapsed ? null : <span className={styles.settingsLabel}>Settings</span>}
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );

  return firstPaint === undefined ? (
    <ChatSessionList topRow={topRow} />
  ) : (
    <ChatSessionList firstPaint={firstPaint} topRow={topRow} />
  );
}
