import { Outlet } from "react-router";

import styles from "./route.module.css";

/**
 * The settings column. The hub and Appearance render directly here; each
 * host-backed section wraps its own page in the settings provider's one read.
 */
export function SettingsLayout() {
  return (
    <div className={styles.settingsColumn}>
      <Outlet />
    </div>
  );
}
export default SettingsLayout;
