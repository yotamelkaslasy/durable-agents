/**
 * The composer's command rows. Ported 1:1 from the reference's
 * `utils/chat-commands.ts`, minus the rows this host cannot perform: the reference's
 * `/new`, `/model` and `/clear` rows are not in this product. The three session
 * commands are `/compact`, `/plan` (plan mode is host truth: `SessionView.planMode`,
 * written by `session.setPlanMode`) and `/goal` (the persisted goal is host truth:
 * `SessionView.goal`, written by `session.goalCommand`); `File` is the `+` menu's
 * action, which this repo does perform — the panel's own file input is its producer.
 */

export type ChatCommand = {
  id: string;
  title: string;
  hint: string;
  group: string;
  /** The name a localized title is not: rendered beside `title` when the two differ. */
  alias?: string;
  /** Overrides `group` as the candidate menu's heading for this row. */
  section?: string;
  /** The row's leading glyph, when the command is an action rather than a slash token. */
  glyph?: "file";
};

export const COMPACT_COMMAND: ChatCommand = {
  id: "compact",
  title: "/compact",
  hint: "Condense earlier history into a durable checkpoint",
  group: "session",
};

/** The reference's own plan row, ported 1:1 (`utils/chat-commands.ts`). */
export const PLAN_COMMAND: ChatCommand = {
  id: "plan",
  title: "/plan",
  hint: "Hold write-class calls until a plan is approved",
  group: "session",
};

/** The reference's own goal row, ported 1:1 (`utils/chat-commands.ts`). */
export const GOAL_COMMAND: ChatCommand = {
  id: "goal",
  title: "/goal",
  hint: "Set or view the goal for a long-running task",
  group: "session",
};

/** The slash commands this host performs, in the order the menu lists them. */
export const CHAT_COMMANDS: ChatCommand[] = [COMPACT_COMMAND, PLAN_COMMAND, GOAL_COMMAND];

/** The composer's `+` menu action: it opens the file picker instead of typing a token. */
export const ADD_FILE_COMMAND: ChatCommand = {
  id: "add-file",
  title: "File",
  hint: "Attach files to this message",
  group: "add",
  section: "Add",
  glyph: "file",
};

/** What the `+` circle lists: the registered commands plus the Add section. */
export const COMPOSER_MENU_COMMANDS: ChatCommand[] = [...CHAT_COMMANDS, ADD_FILE_COMMAND];

export function matchingChatCommands(value: string): ChatCommand[] {
  const trimmed = value.trim();
  if (!trimmed.startsWith("/")) return [];
  const query = trimmed.slice(1).toLowerCase();
  return CHAT_COMMANDS.filter(
    (command) => command.id.startsWith(query) || command.title.slice(1).startsWith(query),
  );
}

/** One unknown leading command token and the sentence that refuses it. */
export interface UnknownCommandRefusal {
  /** The name as typed, without the leading slash. */
  readonly command: string;
  readonly message: string;
}

/**
 * A leading `/name` token that no registered command and no session skill owns.
 *
 * Only a leading token counts: slash text inside a sentence is ordinary prose. The
 * token must end at whitespace or the end of the draft, so a path-shaped `/etc/hosts`
 * is prose too; the escape hatch still names the slash so a reader who typed a typo
 * sees what the host refused and how to send it (`store/run_inbound.py:1097-1115`,
 * `locales/en.yaml:835` in the reference).
 *
 * The session's user-invocable skill names are accepted leading tokens: the composer
 * lists them in the `/` menu, the host commits one `da.skill-invocation` entry for the
 * gesture (`appendSkillInvocations`), and so a skill name is not an unknown command.
 * Names match exactly, because the host's gesture grammar is lower-case; a differently
 * cased token would send prose that invokes nothing, so it is refused instead.
 */
const COMMAND_TOKEN = /^\/(?<name>[A-Za-z0-9][A-Za-z0-9_-]*)(?=\s|$)/;

export function refuseUnknownCommand(
  value: string,
  knownSkills: readonly string[] = [],
): UnknownCommandRefusal | undefined {
  const name = COMMAND_TOKEN.exec(value.trim())?.groups?.["name"];
  if (name === undefined) return undefined;
  const known =
    CHAT_COMMANDS.some((command) => command.id === name.toLowerCase()) ||
    knownSkills.includes(name);
  if (known) return undefined;
  return {
    command: name,
    message:
      `Unknown command \`/${name}\`. Choose a command from the menu, or resend ` +
      "without the leading slash to send it as a regular message.",
  };
}

/** One live `/name` token in the composer draft, in draft coordinates. */
type LeadingSlashToken = {
  readonly start: number;
  readonly end: number;
  readonly name: string;
};

/**
 * The draft's one live slash token: a bare `/name` (optional surrounding whitespace, no
 * argument yet). The menu only opens while the draft has this shape, so a pick replaces
 * exactly these bounds with the chosen row's literal `/name ` text. The `@` token is the
 * caret model's, never this one.
 */
export function leadingSlashToken(value: string): LeadingSlashToken | null {
  const match = /^(?<lead>\s*)\/(?<name>[a-z0-9]+(?:-[a-z0-9]+)*)\s*$/.exec(value);
  const groups = match?.groups;
  if (groups === undefined) return null;
  const lead = groups["lead"] ?? "";
  const name = groups["name"] ?? "";
  const start = lead.length;
  return { start, end: start + name.length + 1, name };
}
