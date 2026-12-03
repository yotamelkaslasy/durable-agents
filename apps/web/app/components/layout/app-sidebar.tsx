import { BrandMark } from "@durable-agents/ui-primitives";
import { Link } from "react-router";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarRail,
} from "./sidebar.tsx";
import { NavMain } from "./nav-main.tsx";
import { ConnectionStatus } from "./connection-status.tsx";
import { NavUser } from "./nav-user.tsx";
import type { TreeFirstPaint } from "./tree-first-paint.ts";
import styles from "./app-sidebar.module.css";

type AppSidebarProps = React.ComponentProps<typeof Sidebar> & {
  /** The dashboard loader's tree first-paint values; absent keeps the tests' defaults. */
  firstPaint?: TreeFirstPaint;
};

export function AppSidebar({ firstPaint, ...props }: AppSidebarProps) {
  return (
    <Sidebar collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <Link to="/dashboard/chat" className={styles.brandLink}>
              <div className={styles.brandMark}>
                <BrandMark className={styles.brandGlyph} />
              </div>
              <span className={styles.brandWordmark}>Durable agents</span>
            </Link>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {firstPaint === undefined ? <NavMain /> : <NavMain firstPaint={firstPaint} />}
      </SidebarContent>
      <SidebarFooter>
        <ConnectionStatus />
        <NavUser />
      </SidebarFooter>
      <SidebarRail className={styles.railCenter} />
    </Sidebar>
  );
}
