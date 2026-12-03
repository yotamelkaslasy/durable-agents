/**
 * The rail's view options: how the session list groups the registry rows and orders
 * their sessions. Two closed sets mirror the reference's viewing store
 * (`stores.ts:17-19,85-86` at the pin): the reference's third group mode
 * (`In one list`) is omitted here (decision D2), because this rail has no flat list.
 *
 * The value is plain component state seeded from the dashboard loader's cookie mirror
 * (`view_options`, one cookie carrying both fields; see
 * `components/layout/tree-first-paint.ts`); `localStorage` (`da-view-options`) stays
 * the reader's record. This module keeps the small parse/persist helpers around that
 * record and the mirror's compact codec:
 * - `parseViewOptionsCookie` reads the loader's cookie value;
 * - `readStoredViewOptions` reads the record, tolerating a missing or foreign field
 *   (that field keeps its default) without writing;
 * - `writeStoredViewOptions` stores the pair;
 * - an unreadable record or cookie reads the defaults.
 *
 * The cookie is one URL-safe value, `<groupBy>.<orderBy>`, or
 * `<groupBy>.<orderBy>.<0|1>` when the `nestForks` flag has been written. The legacy
 * two-part value parses with the flag off. All fields are closed words, so the value is
 * its own compact encoding and needs no JSON.
 */

const SESSION_GROUP_BY_MODES = ["workspace", "workspace-tree"] as const;

/** How the rail lays out the registry rows. */
export type SessionGroupBy = (typeof SESSION_GROUP_BY_MODES)[number];

const SESSION_ORDER_BY_MODES = ["manual", "updated"] as const;

/** How a group orders its sessions. */
export type SessionOrderBy = (typeof SESSION_ORDER_BY_MODES)[number];

/** The rail's exclusive view choices plus the workspace-tree nesting flag. */
export interface SessionViewOptions {
  readonly groupBy: SessionGroupBy;
  readonly orderBy: SessionOrderBy;
  /** Nest forks under their creator in `workspace-tree`; absent means off. */
  readonly nestForks?: boolean;
}

/**
 * What an absent or unreadable preference means: the reference's own initial state
 * (`stores.ts:85-86`) — sibling Workspace sections, newest-updated first.
 */
export const DEFAULT_VIEW_OPTIONS: SessionViewOptions = {
  groupBy: "workspace",
  orderBy: "updated",
};

/** The first-paint cookie the dashboard loader reads; one value carries both fields. */
export const VIEW_OPTIONS_COOKIE_NAME = "view_options";

const VIEW_OPTIONS_STORAGE_KEY = "da-view-options";

function isGroupBy(value: unknown): value is SessionGroupBy {
  return typeof value === "string" && (SESSION_GROUP_BY_MODES as readonly string[]).includes(value);
}

function isOrderBy(value: unknown): value is SessionOrderBy {
  return typeof value === "string" && (SESSION_ORDER_BY_MODES as readonly string[]).includes(value);
}

/**
 * The cookie value as a pair, or null when absent, malformed or naming a mode this
 * rail does not have. A partial value is refused rather than completed: the loader's
 * `source` must be the cookie only when the whole mirror parsed.
 */
export function parseViewOptionsCookie(
  value: string | null | undefined,
): SessionViewOptions | null {
  if (value === null || value === undefined || value === "") return null;
  const parts = value.split(".");
  if (parts.length !== 2 && parts.length !== 3) return null;
  const [groupBy, orderBy, nest] = parts;
  if (!isGroupBy(groupBy) || !isOrderBy(orderBy)) return null;
  if (nest === undefined) return { groupBy, orderBy };
  if (nest !== "0" && nest !== "1") return null;
  return { groupBy, orderBy, nestForks: nest === "1" };
}

/** The cookie value: the dotted pair, plus the flag only when it was written. */
export function serializeViewOptionsCookie(options: SessionViewOptions): string {
  const pair = `${options.groupBy}.${options.orderBy}`;
  if (options.nestForks === undefined) return pair;
  return `${pair}.${options.nestForks ? "1" : "0"}`;
}

/**
 * The stored record, with each field defaulted on its own so a record written by an
 * older build still yields its known half. Reads never write: the loader's migration
 * effect is the one writer.
 */
export function readStoredViewOptions(): SessionViewOptions {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_VIEW_OPTIONS;
    const raw = localStorage.getItem(VIEW_OPTIONS_STORAGE_KEY);
    if (raw === null) return DEFAULT_VIEW_OPTIONS;
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return DEFAULT_VIEW_OPTIONS;
    }
    const record = parsed as Record<string, unknown>;
    const base = {
      groupBy: isGroupBy(record["groupBy"]) ? record["groupBy"] : DEFAULT_VIEW_OPTIONS.groupBy,
      orderBy: isOrderBy(record["orderBy"]) ? record["orderBy"] : DEFAULT_VIEW_OPTIONS.orderBy,
    };
    return typeof record["nestForks"] === "boolean"
      ? { ...base, nestForks: record["nestForks"] }
      : base;
  } catch {
    return DEFAULT_VIEW_OPTIONS;
  }
}

/** Persist the pair. The cookie mirror is written by `tree-first-paint.ts`. */
export function writeStoredViewOptions(options: SessionViewOptions): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(VIEW_OPTIONS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // A private window refuses the write; the tree still moves this visit.
  }
}
