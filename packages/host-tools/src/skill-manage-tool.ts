import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import {
  SkillWriteError,
  type SkillOperation,
  type SkillWriteOutcome,
  type SkillWriter,
} from "@durable-agents/host-skills";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";

/**
 * `skill_manage`: the one write path into the skill library — the model's procedural
 * memory. One `operations` array with a per-action shape, applied atomically: any
 * failure rolls every touched skill back, so a batch that fails halfway leaves the
 * library byte-identical.
 *
 * The tool names a skill, never a root. `create` lands in the host's data-directory
 * library; an edit follows the skill to the user root it already lives in; a skill in
 * the project root is refused unless the host opted in per write. The root decision
 * lives in `@durable-agents/host-skills`' write seam, not here.
 */

const SKILL_MANAGE_DESCRIPTION =
  "Create, update or delete skills: your procedural memory for recurring tasks. The call is an " +
  "operations array (a single edit is a list of one); it applies atomically — any failure rolls " +
  "every touched skill back. A new skill lands in the user data library; a patch edits the skill " +
  "where it already lives, and a skill in the project repository is read-only to this tool. " +
  "Write lessons, not logs: imperative rule + why, no PR numbers/dates/incident narration, one " +
  "rule per lesson, references/ named by topic (extend before adding).";

const nameSchema = Type.String({
  description: "Kebab-case skill name; the address the skill catalog and the skill tool use.",
});

const fileSchema = Type.Object({
  path: Type.String({
    description: "Path relative to the skill directory, under references/, scripts/ or templates/.",
  }),
  content: Type.String({ description: "Full text of the supporting file." }),
});

const createOperationSchema = Type.Object({
  action: Type.Literal("create"),
  name: nameSchema,
  description: Type.String({
    description: "Use when <trigger>. <behavior>. At most 500 characters; the catalog shows it.",
  }),
  body: Type.String({
    description: "Markdown instruction body. The YAML frontmatter is generated from the fields.",
  }),
  whenToUse: Type.Optional(
    Type.String({ description: "Optional extra routing guidance, carried but not catalogued." }),
  ),
  files: Type.Optional(Type.Array(fileSchema)),
});

const patchReplaceOperationSchema = Type.Object({
  action: Type.Literal("patch"),
  name: nameSchema,
  oldString: Type.String({
    description: "Exact text to replace; it must occur exactly once in SKILL.md.",
  }),
  newString: Type.String({ description: "Replacement; an empty string deletes the match." }),
});

const patchContentOperationSchema = Type.Object({
  action: Type.Literal("patch"),
  name: nameSchema,
  content: Type.String({
    description: "Full SKILL.md rewrite (replaces the whole file; last resort).",
  }),
});

const writeFileOperationSchema = Type.Object({
  action: Type.Literal("write_file"),
  name: nameSchema,
  filePath: Type.String({ description: "Path relative to the skill directory." }),
  fileContent: Type.String({ description: "Full text of the supporting file." }),
});

const removeFileOperationSchema = Type.Object({
  action: Type.Literal("remove_file"),
  name: nameSchema,
  filePath: Type.String({ description: "Path relative to the skill directory." }),
});

const deleteOperationSchema = Type.Object({
  action: Type.Literal("delete"),
  name: nameSchema,
});

const skillParameters = Type.Object({
  operations: Type.Array(
    Type.Union([
      createOperationSchema,
      patchReplaceOperationSchema,
      patchContentOperationSchema,
      writeFileOperationSchema,
      removeFileOperationSchema,
      deleteOperationSchema,
    ]),
    { description: "Ordered operations; each names its target skill and one action's shape." },
  ),
});

const skillManageOutputSchema = Type.Object({
  skills: Type.Array(Type.String()),
  operations: Type.Array(
    Type.Object({
      action: Type.String(),
      name: Type.String(),
      path: Type.String(),
      source: Type.String(),
    }),
  ),
});

/** The raw element shape: the schema has validated it, the seam validates it again. */
interface RawOperation {
  readonly action: string;
  readonly name: string;
  readonly description?: string;
  readonly body?: string;
  readonly whenToUse?: string;
  readonly files?: readonly { readonly path: string; readonly content: string }[];
  readonly oldString?: string;
  readonly newString?: string;
  readonly content?: string;
  readonly filePath?: string;
  readonly fileContent?: string;
}

/**
 * Translate the model-supplied operations into the write seam's closed union. Each
 * branch copies only its own action's fields, so an action's text slot can never be
 * read by another action even if a caller bypasses the schema.
 */
function toOperations(raw: readonly RawOperation[]): SkillOperation[] {
  return raw.map((operation): SkillOperation => {
    switch (operation.action) {
      case "create":
        return {
          action: "create",
          name: operation.name,
          description: operation.description ?? "",
          body: operation.body ?? "",
          ...(operation.whenToUse === undefined ? {} : { whenToUse: operation.whenToUse }),
          ...(operation.files === undefined
            ? {}
            : {
                files: operation.files.map((file) => ({ path: file.path, content: file.content })),
              }),
        };
      case "patch":
        return operation.content === undefined
          ? {
              action: "patch",
              name: operation.name,
              oldString: operation.oldString ?? "",
              newString: operation.newString ?? "",
            }
          : { action: "patch", name: operation.name, content: operation.content };
      case "write_file":
        return {
          action: "write_file",
          name: operation.name,
          filePath: operation.filePath ?? "",
          fileContent: operation.fileContent ?? "",
        };
      case "remove_file":
        return {
          action: "remove_file",
          name: operation.name,
          filePath: operation.filePath ?? "",
        };
      case "delete":
        return { action: "delete", name: operation.name };
      default:
        throw new Error(
          'unknown skill_manage action "' +
            operation.action +
            '"; use create, patch, write_file, remove_file or delete',
        );
    }
  });
}

function outcomeLine(outcome: SkillWriteOutcome): string {
  return (
    "- " +
    outcome.action +
    " `" +
    outcome.name +
    "` -> " +
    outcome.path +
    " (" +
    outcome.source +
    ")"
  );
}

export function createSkillManageTool(
  writer: SkillWriter,
): ToolRegistration<typeof skillParameters> {
  return defineTool({
    name: "skill_manage",
    description: SKILL_MANAGE_DESCRIPTION,
    parameters: skillParameters,
    structuredOutputSchema: skillManageOutputSchema,
    async execute(args, api) {
      const cwd = api.env?.cwd;
      let outcomes: readonly SkillWriteOutcome[];
      try {
        const result = await writer.apply(
          toOperations(args.operations),
          cwd === undefined ? {} : { cwd },
        );
        outcomes = result.outcomes;
      } catch (error) {
        if (error instanceof SkillWriteError) {
          throw new Error(error.code + ": " + error.message);
        }
        throw error;
      }
      const names = [...new Set(outcomes.map((outcome) => outcome.name))];
      const lines = [
        outcomes.length + (outcomes.length === 1 ? " operation applied:" : " operations applied:"),
        ...outcomes.map(outcomeLine),
      ];
      return {
        output: textOutput(lines.join("\n")),
        structuredOutput: {
          skills: names,
          operations: outcomes.map((outcome) => ({
            action: outcome.action,
            name: outcome.name,
            path: outcome.path,
            source: outcome.source,
          })),
        },
      };
    },
  });
}
