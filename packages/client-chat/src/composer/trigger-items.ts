import type { SkillListItem } from "@durable-agents/contracts";

import type { ChatCommand } from "./chat-commands.ts";
import type { ReferenceCompletionItem } from "./reference-completions.ts";

/**
 * The trigger menu's data model. Both composer triggers — `/` and `@` — publish
 * `TriggerGroup`s into one listbox, so a row's heading, alias, drill affordance and
 * status are data the sources produce rather than branches the menu takes.
 */

/**
 * The rows one source may show before it is cut. Applied per source, never as one pool: the
 * `@` source's listing was the original owner, and a shared pool let three commands hide most
 * of an unbounded skill catalog.
 */
const TRIGGER_MENU_ITEM_CAP = 8;

const COMMAND_TRIGGER_SOURCE = "slash";
const SKILL_TRIGGER_SOURCE = "skills";
const REFERENCE_TRIGGER_SOURCE = "references";

/** The exact mark upstream's `/` menu prefixes a user-only skill's description with. */
const USER_ONLY_MARK = "user-only · ";

/** How a pick resolves a row whose list continues one level down. */
export type TriggerVerb = "drill";

/** The menu's one highlight: one row across every source's rows. */
export type TriggerHighlight = { source: string; index: number };

export type TriggerItem = {
  id: string;
  label: string;
  /** The name behind a label that is not the name in another letter case (upstream's alias). */
  name?: string;
  description?: string;
  /** The row's leading badge. DC's reference kinds are already its three glyphs. */
  icon?: ReferenceCompletionItem["kind"];
  /** An action row's own leading glyph, in the same seat as the reference badge. */
  glyph?: "file";
  /** The heading emitted above the first row of a run sharing it. */
  section?: string;
  /** A row whose list continues one level down, with the keyboard twin that drills it. */
  drill?: boolean;
};

export type TriggerGroup = {
  source: string;
  /** The source's title row; upstream suppresses it when any of the group's rows carries a section. */
  title?: string;
  status: "ready" | "pending";
  items: TriggerItem[];
  /** DC's own honest footer: why the source has no rows, or that its listing is capped. */
  note?: string;
};

export type TriggerCrumb = { label: string; value: string; current?: boolean };

/**
 * The `@` source's live read state. The host answers ranked candidates and never
 * reports a cap (it ranks and caps server-side), so there is no truncation fact here:
 * a pending read keeps the previous rows while the refinement runs.
 */
export type ReferenceWorkspaceStatus = {
  loading: boolean;
  error: boolean;
};

/** One option row's element id, and the listbox's `aria-activedescendant` target. */
export function triggerOptionId(source: string, index: number): string {
  return `dc-trigger-option-${source}-${index}`;
}

/** The `/` source: the registered commands, their `group` as the heading. */
export function commandGroup(commands: ChatCommand[]): TriggerGroup {
  return {
    source: COMMAND_TRIGGER_SOURCE,
    title: "Commands",
    status: "ready",
    items: commands.map((command) => ({
      id: command.id,
      label: command.title,
      description: command.hint,
      section: command.section ?? command.group,
      ...(command.alias === undefined ? {} : { name: command.alias }),
      ...(command.glyph === undefined ? {} : { glyph: command.glyph }),
    })),
  };
}

/**
 * The `/` menu's dynamic rows: one session's user-invocable skill catalog, as the app's
 * catalog read provides it. Rows are `/name` with the description right-aligned; a skill
 * the model cannot invoke (user-explicit only) wears upstream's exact `user-only · ` description
 * prefix. The row cap is this source's own, applied by `capTriggerGroups`.
 */
export function skillGroup(skills: readonly SkillListItem[]): TriggerGroup {
  return {
    source: SKILL_TRIGGER_SOURCE,
    title: "Skills",
    status: "ready",
    items: skills.map((skill) => ({
      id: `skill:${skill.name}`,
      label: `/${skill.name}`,
      description: skill.modelInvocable
        ? skill.description
        : `${USER_ONLY_MARK}${skill.description}`,
    })),
  };
}

/**
 * The `/` draft's matching skills. The menu shows only while the draft is a bare
 * `/token` (`leadingSlashToken`'s shape), so a submitted `/name args` line never reopens
 * it. Ranking is upstream's shape simplified: name-prefix hits first, then name hits, then
 * description-only hits, each bucket in catalog order; the query is case-insensitive.
 */
export function matchingSkillItems(
  skills: readonly SkillListItem[],
  value: string,
): readonly SkillListItem[] {
  // Leading whitespace is the composer's, but a trailing one means the token is already
  // followed by an argument (or the pick's own closing space): the list closes, exactly as
  // the command source closes once the draft leaves its bare token.
  const draft = value.trimStart();
  if (!draft.startsWith("/")) return [];
  const query = draft.slice(1).toLowerCase();
  // A bare "/" lists the whole catalog (upstream's empty query); any whitespace after the
  // token means an argument has begun, so the list closes.
  if (query === "") return skills;
  if (/\s/.test(query)) return [];
  const rankOf = (skill: SkillListItem): number => {
    const name = skill.name.toLowerCase();
    if (name.startsWith(query)) return 0;
    if (name.includes(query)) return 1;
    if (skill.description.toLowerCase().includes(query)) return 2;
    return -1;
  };
  return skills
    .map((skill, index) => ({ skill, index, rank: rankOf(skill) }))
    .filter((entry) => entry.rank !== -1)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.skill);
}

/**
 * The `@` source: the host's ranked candidates as rows, plus the status the source
 * owns. A pending refinement keeps the previous rows visible and marks the group
 * `pending`, so the shared keyboard refuses to settle a row the read has superseded.
 * `note` is only the honest reason an empty listing is empty. A directory row is
 * drillable: `Tab`/the chevron drill, `Enter`/click settles the folder.
 */
export function referenceGroup(
  items: ReadonlyArray<ReferenceCompletionItem>,
  status?: ReferenceWorkspaceStatus,
): TriggerGroup {
  const note = referenceNote(items.length, status);
  return {
    source: REFERENCE_TRIGGER_SOURCE,
    title: "References",
    status: status?.loading === true ? "pending" : "ready",
    items: items.map((item) => ({
      id: item.id,
      label: item.label,
      icon: item.kind,
      ...(item.section === undefined ? {} : { section: item.section }),
      ...(item.kind === "directory" ? { drill: true } : {}),
      ...(item.detail === undefined ? {} : { description: item.detail }),
    })),
    ...(note === undefined ? {} : { note }),
  };
}

function referenceNote(count: number, status?: ReferenceWorkspaceStatus): string | undefined {
  if (count > 0) return undefined;
  if (status?.loading === true) return "Loading workspace files…";
  if (status?.error === true) return "Workspace files unavailable";
  return undefined;
}

/**
 * Trims each group's rows to its own cap, keeping its status and note. A group that was cut
 * states how many rows it withheld: the menu renders the note after the rows, so a truncated
 * catalog is never silent. An existing note keeps its sentence and gains the count.
 */
export function capTriggerGroups(
  groups: readonly TriggerGroup[],
  cap = TRIGGER_MENU_ITEM_CAP,
): TriggerGroup[] {
  const bound = Math.max(cap, 0);
  return groups.map((group) => {
    const items = group.items.slice(0, bound);
    if (items.length === group.items.length) return group;
    const withheld = `${group.items.length - items.length} more — keep typing to narrow`;
    return {
      ...group,
      items,
      note: group.note === undefined ? withheld : `${group.note} ${withheld}`,
    };
  });
}
