import { Link } from "react-router";

import type { SettingsSection } from "../sections.ts";
import styles from "./settings-section-card.module.css";

export interface SettingsSectionCardProps {
  readonly section: SettingsSection;
}

/**
 * One whole-card link: the artwork in its fixed 48px frame, then the section's
 * name and its one sentence. The card is the link, so the pointer and keyboard
 * targets are the same box.
 */
export function SettingsSectionCard({ section }: SettingsSectionCardProps) {
  const { Artwork } = section;
  return (
    <Link to={section.to} className={styles.card}>
      <span className={styles.artworkFrame}>
        <Artwork size={36} className={styles.artwork} />
      </span>
      <span className={styles.copy}>
        <span className={styles.title}>{section.title}</span>
        <span className={styles.description}>{section.description}</span>
      </span>
    </Link>
  );
}
