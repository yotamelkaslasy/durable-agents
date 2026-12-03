import type { FileReferenceCandidate, SessionReferenceCandidate } from "@durable-agents/contracts";

/**
 * The `@` popover's row model, fed by two host reads: the ranked path-only
 * `fileReferences` candidates and the metadata-only `sessionReferences` candidates.
 *
 * The host owns discovery, ranking and caching; the page turns both answers into the
 * shape the shared trigger menu draws, so the popover carries no filesystem or session
 * knowledge. A session row's label is the display title, its id is the session id the
 * mention spells, and its section separates a direct subagent from any other session
 * (the host states which is which, so the client never infers it).
 *
 * Session references carry no relative age (PLAN deviation 7): the row's detail is the
 * workspace location only, and only when it differs from the requesting session's.
 */

/** The section headings the merged menu renders (upstream's file/session/subagent order). */
export type ReferenceSection = "Files" | "Sessions" | "Subagents";

export type ReferenceCompletionItem = {
  id: string;
  label: string;
  kind: "file" | "session" | "directory";
  detail?: string;
  section?: ReferenceSection;
};

/**
 * Map the host's ranked file candidates to rows. Directories label with a trailing
 * slash so the popover keeps the mention open one level down; a nested path names its
 * parent as the detail (a root entry has none to name), exactly upstream's own file-row
 * projection. The 8-row cap is `capTriggerGroups`'s, shared with every other source.
 */
export function referenceItemsFromCandidates(
  candidates: readonly FileReferenceCandidate[],
): ReferenceCompletionItem[] {
  return candidates.map((candidate) => {
    const slash = candidate.path.lastIndexOf("/");
    const name = slash < 0 ? candidate.path : candidate.path.slice(slash + 1);
    const parent = slash < 0 ? "" : candidate.path.slice(0, slash);
    return {
      id: candidate.path,
      label: candidate.kind === "directory" ? `${name}/` : name,
      kind: candidate.kind,
      section: "Files",
      ...(parent === "" ? {} : { detail: parent }),
    };
  });
}

/**
 * Map the host's ranked session candidates to rows. The label is the display title
 * (the current title, falling back to the id) and the id is the session id the pick
 * spells as `@session:<id>`. A direct subagent gets the `Subagents` section, every
 * other session `Sessions`; the workspace location is named only when it differs from
 * the requesting session's own.
 */
export function referenceItemsFromSessions(
  candidates: readonly SessionReferenceCandidate[],
): ReferenceCompletionItem[] {
  return candidates.map((candidate) => ({
    id: candidate.sessionId,
    label: candidate.displayTitle ?? candidate.label,
    kind: "session",
    section: candidate.directSubagent ? "Subagents" : "Sessions",
    ...(candidate.sameWorkspace || candidate.cwd === undefined ? {} : { detail: candidate.cwd }),
  }));
}
