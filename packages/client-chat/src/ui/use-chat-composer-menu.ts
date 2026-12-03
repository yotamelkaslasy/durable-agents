import { useState } from "react";
import type { SkillListItem } from "@durable-agents/contracts";
import {
  COMPOSER_MENU_COMMANDS,
  matchingChatCommands,
  type ChatCommand,
} from "../composer/chat-commands.ts";
import { matchingSkillItems } from "../composer/trigger-items.ts";

/** The absent skill catalog: no session read has landed, so the menu's Skills group is omitted. */
const NO_SKILLS: readonly SkillListItem[] = [];

export type ChatComposerMenuInput = {
  readonly draft: string;
  readonly onDraftChange: (value: string) => void;
  /** The session's skill catalog; absent (no session read yet) omits the menu's Skills group. */
  readonly catalog: readonly SkillListItem[] | undefined;
};

export type ChatComposerMenu = {
  readonly commandMenuOpen: boolean;
  readonly menuCommands: ChatCommand[];
  readonly menuSkills: readonly SkillListItem[];
  readonly changeDraft: (value: string) => void;
  readonly openMenu: () => void;
  readonly closeMenu: () => void;
};

export function useChatComposerMenu({
  draft,
  onDraftChange,
  catalog,
}: ChatComposerMenuInput): ChatComposerMenu {
  // The `+` launcher seeds the same menu `/` opens, on its Add section, so `File`
  // is reachable without typing a command. Closed, the `/` source is the draft's
  // own filtered commands.
  const [commandMenuOpen, setCommandMenuOpen] = useState(false);
  const menuCommands = commandMenuOpen ? COMPOSER_MENU_COMMANDS : matchingChatCommands(draft);
  // One Skills group, filtered by the same draft as the commands: a bare `/query` chooses
  // rows, and a line that already carries arguments matches nothing, which closes the menu
  // before the submission that follows. The `+` launcher's menu is the Add section only.
  const menuSkills = commandMenuOpen ? NO_SKILLS : matchingSkillItems(catalog ?? NO_SKILLS, draft);
  // Typing is what ends the menu the `+` seeded; the reference closes it from an
  // effect watching the draft, and closing it here from the change that caused the
  // change is the same fact without a second render pass.
  const changeDraft = (value: string) => {
    setCommandMenuOpen(false);
    onDraftChange(value);
  };
  const openMenu = () => setCommandMenuOpen(true);
  const closeMenu = () => setCommandMenuOpen(false);

  return { commandMenuOpen, menuCommands, menuSkills, changeDraft, openMenu, closeMenu };
}
