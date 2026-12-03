import { SETTINGS_SECTIONS } from "../sections.ts";
import { SettingsSectionCard } from "./settings-section-card.tsx";
import styles from "./settings-hub.module.css";

/** The settings index: one card per section, in `SETTINGS_SECTIONS` order. */
export function SettingsHub() {
  return (
    <section className={styles.hub} aria-labelledby="settings-hub-title">
      <header className={styles.header}>
        <h1 className={styles.title} id="settings-hub-title">
          Settings
        </h1>
        <p className={styles.subtitle}>Configure the host and this browser.</p>
      </header>
      <div className={styles.cards}>
        {SETTINGS_SECTIONS.map((section) => (
          <SettingsSectionCard key={section.id} section={section} />
        ))}
      </div>
    </section>
  );
}
