import {
  Avatar,
  AvatarFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconChevronsUpDownMedium,
} from "@durable-agents/ui-primitives";

import { ThemeToggle } from "../theme-toggle.tsx";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "./sidebar.tsx";
import styles from "./nav-user.module.css";

/** One local user. The menu is the seat a later account can fill. */
const LOCAL_USER = {
  name: "Local",
  detail: "This machine",
  initial: "L",
};

export function NavUser() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton size="lg" className={styles.userMenuTrigger} />}
          >
            <Avatar className={styles.userAvatar}>
              <AvatarFallback className={styles.avatarFallback}>
                {LOCAL_USER.initial}
              </AvatarFallback>
            </Avatar>
            {collapsed ? null : (
              <div className={styles.userIdentity}>
                <span className={styles.userName}>{LOCAL_USER.name}</span>
                <span className={styles.userEmail}>{LOCAL_USER.detail}</span>
              </div>
            )}
            {collapsed ? null : <IconChevronsUpDownMedium className={styles.chevronIcon} />}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={styles.lg} side="top" align="center" sideOffset={5}>
            <DropdownMenuItem className={styles.centeredItem} closeOnClick={false}>
              <ThemeToggle />
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className={styles.logoutAction} disabled>
              Signed in on this machine
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
