/**
 * How the rail names a registry workspace row. The host stores the first-use default's
 * title verbatim (`default-workspace`) and the page maps exactly that value to the
 * reader-facing label; every other title renders as stored. Upstream localizes this mapping
 * through its locale package; this repo has no i18n, so the literal is the whole
 * translation (recorded deviation D4 in the workspace-registry plan).
 *
 * Pure string work on purpose — this module runs in the browser bundle. No basename
 * fallback is needed any more: the registry is the label's owner, and every row has a
 * host-validated title.
 */

import {
  DEFAULT_WORKSPACE_DISPLAY_TITLE,
  DEFAULT_WORKSPACE_TITLE,
} from "@durable-agents/contracts";

/**
 * The rail key for the bucket of sessions the registry does not name: a session whose
 * row was deleted, or one that could not be attached when it was created. It is the
 * same key the closed-folder localStorage record uses, so the bucket collapses.
 */
export const UNGROUPED_GROUP_KEY = "ungrouped";

/** One workspace row's display title: the automatic default's mapping, else verbatim. */
export function workspaceDisplayTitle(title: string): string {
  return title === DEFAULT_WORKSPACE_TITLE ? DEFAULT_WORKSPACE_DISPLAY_TITLE : title;
}
