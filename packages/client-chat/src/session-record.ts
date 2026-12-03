/**
 * The one null-prototype session record the composer-side stores key their state by.
 *
 * A session id that matches an inherited key (`__proto__`, `constructor`, …) must become an own
 * entry, never a prototype write; and copying one must not lose that null prototype to an object
 * spread. Four stores hold per-session maps, so the two functions live here rather than in each.
 */
export function sessionRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/** Copy one session record without losing its null prototype to an object spread. */
export function copyRecord<T>(source: Record<string, T>): Record<string, T> {
  return Object.assign(sessionRecord<T>(), source);
}
