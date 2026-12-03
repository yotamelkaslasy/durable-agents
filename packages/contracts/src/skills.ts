import { Type } from "typebox";

/**
 * The browser skill catalog: one session's user-invocable skills plus the one policy
 * flag the composer needs to mark a user-only skill. These are display facts, not the
 * model-facing catalog (a Pi prompt section) and not the loaded definition.
 */
export interface SkillListItem {
  /** Kebab-case identifier: the token after "/" and the exact skill tool argument. */
  readonly name: string;
  /** Short routing description; the host normalizes it like the model catalog's. */
  readonly description: string;
  /** Optional extra routing guidance. Carried, not rendered by the menu. */
  readonly whenToUse?: string;
  /** Absolute instruction-file path, when the provider supplies one. */
  readonly path?: string;
  /** Whether the model catalog also lists the skill; false renders the user-only mark. */
  readonly modelInvocable: boolean;
}

/** The list method's answer. A session with no user-invocable skill answers an empty list. */
export interface SkillListValue {
  readonly skills: SkillListItem[];
}

/** One skill's full definition, for the composer's preview dialog after a chip click. */
export interface SkillContent {
  readonly name: string;
  readonly description: string;
  readonly whenToUse?: string;
  readonly path?: string;
  /** The instruction body exactly as the skill tool loads it. */
  readonly content: string;
}

/** The content method's answer: absent when the name resolves to no discovered skill. */
export interface SkillContentValue {
  readonly skill?: SkillContent;
}

const SkillListItemSchema = Type.Object({
  name: Type.String(),
  description: Type.String(),
  whenToUse: Type.Optional(Type.String()),
  path: Type.Optional(Type.String()),
  modelInvocable: Type.Boolean(),
});

const SkillContentSchema = Type.Object({
  name: Type.String(),
  description: Type.String(),
  whenToUse: Type.Optional(Type.String()),
  path: Type.Optional(Type.String()),
  content: Type.String(),
});

/** The list method's return schema; shared by the wire declaration and the gateway adapter. */
export const SkillListValueSchema = Type.Object({ skills: Type.Array(SkillListItemSchema) });

/** The content method's return schema; the skill field is omitted for a miss. */
export const SkillContentValueSchema = Type.Object({ skill: Type.Optional(SkillContentSchema) });
