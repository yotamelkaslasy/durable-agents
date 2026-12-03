/**
 * The one factory for client UI stores.
 *
 * Client state is small, typed and UI-only: preferences, disclosure, drafts, and the open/flags
 * the new panels will use. Server facts stay on the Chord view (`SessionView` / `Directory`);
 * a store never mirrors host data. Each store is declared once at module level with its initial
 * state and its complete write set — components read through the typed hook and write through
 * the actions, so there is no second write path to audit.
 *
 * The middleware stack is deliberately minimal: `devtools` (enabled only in development; it is
 * inert in production) and nothing else. No `persist` middleware — whole-store persistence
 * conflates "which slice is durable" with "every field is durable", and the reference retired it
 * for the same reason. A persisted store writes its own narrow snapshot through
 * `./store-storage.ts` instead, and hydrates in an effect after paint (`hasHydrated`).
 */
import type { StateCreator } from "zustand";
import { create } from "zustand";
import { devtools } from "zustand/middleware";

/** What a store initializer sees: the mutators `devtools` adds to `setState`, and nothing else. */
export type AppStoreInitializer<T> = StateCreator<T, [["zustand/devtools", never]], []>;

/**
 * Create an app store under `name` (the devtools label). The initializer returns the complete
 * state value: actions included, because a store's actions are its write set and never change
 * identity.
 */
export function createAppStore<T>(name: string, initializer: AppStoreInitializer<T>) {
  return create<T>()(devtools(initializer, { name, enabled: import.meta.env.DEV }));
}
