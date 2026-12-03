import { Link } from "react-router";

import styles from "./not-found.module.css";

/** The address matched no route. Renders outside the dashboard shell on purpose. */
export default function NotFoundPage() {
  return (
    <main className={styles.notFound}>
      <h1 className={styles.heading}>404</h1>
      <p className={styles.details}>This address does not exist.</p>
      <Link className={styles.link} to="/dashboard/chat">
        Go to chat
      </Link>
    </main>
  );
}
