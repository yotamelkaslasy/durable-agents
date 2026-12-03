import { type Static, Type } from "typebox";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import type { InteractionBroker, QuestionAnswer } from "@durable-agents/host-interaction";
import { writeSessionStatus } from "@durable-agents/host-session";
import { textOutput } from "./text-output.js";
import type { WaitForDecision } from "./types.js";

/**
 * `ask_user_question`: the model asks, the run parks as `interrupted`, and the answer
 * comes back as the tool result.
 *
 * The input and output shapes are the reference's own (`ask-defs.ts:26-60`,
 * `ask-user.test.ts`), because the web's existing `ask_user_question` row reads
 * exactly those two shapes (`tool-row-kinds.ts:217-259`): up to four questions per
 * call, two to six labelled options each, and answers keyed by the question id with
 * the selected labels echoed back. The seat shows one question at a time; each
 * question is its own interrupt, so the page can answer in order without a second
 * card kind.
 *
 * The answer is also the tool's declared `structuredOutput`, so a program that calls
 * the tool (a Code Mode script's `executeTool`) receives `{answers}` instead of the
 * model-facing text. The skipped path (every question unanswered) returns the same
 * canonical value beside its error detail; invalid input is an error result with no
 * canonical value, exactly as the reference declares the schema.
 */

const ASK_MAX_QUESTIONS = 4;
const ASK_MAX_QUESTION_CHARS = 300;
const ASK_MAX_DETAIL_CHARS = 300;
const ASK_MAX_QUESTION_ID_CHARS = 64;
const ASK_MAX_OPTIONS = 6;
const ASK_MAX_OPTION_LABEL_CHARS = 120;
const ASK_MAX_OPTION_DESCRIPTION_CHARS = 200;
const ASK_MAX_CUSTOM_CHARS = 400;

const askOptionSchema = Type.Object({
  label: Type.String({
    minLength: 1,
    maxLength: ASK_MAX_OPTION_LABEL_CHARS,
    description: "Short user-facing option label.",
  }),
  description: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: ASK_MAX_OPTION_DESCRIPTION_CHARS,
      description: "One sentence explaining the tradeoff or impact.",
    }),
  ),
});

const askQuestionSchema = Type.Object({
  id: Type.String({
    minLength: 1,
    maxLength: ASK_MAX_QUESTION_ID_CHARS,
    description: "Stable id for this question; echoed in the answer.",
  }),
  question: Type.String({
    minLength: 1,
    maxLength: ASK_MAX_QUESTION_CHARS,
    description: "The specific question to ask the user.",
  }),
  detail: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: ASK_MAX_DETAIL_CHARS,
      description: "Supporting text rendered with the question but kept out of the option labels.",
    }),
  ),
  header: Type.Optional(
    Type.String({
      minLength: 1,
      maxLength: 40,
      description: 'Optional short heading for the question, such as "Confirm".',
    }),
  ),
  options: Type.Optional(
    Type.Array(askOptionSchema, {
      maxItems: ASK_MAX_OPTIONS,
      description:
        'Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to its label.',
    }),
  ),
  multi_select: Type.Optional(
    Type.Boolean({
      description: "Whether the user may select more than one option. Defaults to false.",
    }),
  ),
});

const askSchema = Type.Object({
  questions: Type.Array(askQuestionSchema, {
    minItems: 1,
    maxItems: ASK_MAX_QUESTIONS,
    description: "Questions to ask the user before continuing.",
  }),
});

type AskInput = Static<typeof askSchema>;

/** One answer in the reference's own output shape: selected labels, plus the reader's words. */
type AskAnswer = {
  readonly id: string;
  readonly selected: string[];
  readonly custom?: string;
};

/** The canonical value programs receive: the reference's `{answers}` output schema. */
const askOutputSchema = Type.Object({
  answers: Type.Array(
    Type.Object({
      id: Type.String(),
      selected: Type.Array(Type.String()),
      custom: Type.Optional(Type.String()),
    }),
  ),
});

const ASK_DESCRIPTION =
  "Ask the user a concise question when you need confirmation, a choice, or missing information before continuing. Options are " +
  "optional; when you offer them, offer at most 6. The answer echoes the question ids. If you recommend an option, put it first and " +
  'append "(Recommended)" to its label. A header, when you set one, is a short heading such as "Confirm". The run waits for the answer.';

const ASK_USER_QUESTION_TOOL_NAME = "ask_user_question";

/** The tool factory. The broker is the host's; a test can pass its own. */
export function createAskUserQuestionTool(
  decisions: InteractionBroker,
  waitForDecision: WaitForDecision,
): ToolRegistration<typeof askSchema> {
  return defineTool({
    name: ASK_USER_QUESTION_TOOL_NAME,
    description: ASK_DESCRIPTION,
    parameters: askSchema,
    structuredOutputSchema: askOutputSchema,
    executionMode: "sequential",
    async execute(args, api, context) {
      const questions = normalizeQuestions(args);
      if (questions === undefined) {
        const error = `invalid ask_user_question input: every question needs an id and a question, and at most ${ASK_MAX_OPTIONS} options`;
        return {
          output: textOutput(error),
          isError: true,
          details: { answers: [], error },
        };
      }
      const answers: AskAnswer[] = [];
      const sessionId = String(api.conversationId);
      for (const [index, question] of questions.entries()) {
        const options = (question.options ?? []).map((option, optionIndex) => ({
          id: `opt-${optionIndex + 1}`,
          label: option.label,
          ...(option.description === undefined ? {} : { description: option.description }),
        }));
        const header = question.header?.trim();
        const pending = decisions.addQuestion({
          sessionId,
          prompt: question.question,
          ...(header === undefined || header.length === 0 ? {} : { header }),
          ...(question.detail === undefined ? {} : { detail: question.detail }),
          options,
          multiple: question.multi_select === true,
          ownAnswer: true,
          index: index + 1,
          total: questions.length,
        });
        await writeSessionStatus(api, api.conversationId, "interrupted", context);
        await decisions.publish(sessionId);
        let answer: QuestionAnswer;
        try {
          answer = await waitForDecision(pending.wait, context);
        } finally {
          decisions.forget("question", pending.question.id);
          await writeSessionStatus(api, api.conversationId, "running", context);
          await decisions.publish(sessionId);
        }
        const selected = answer.optionIds.flatMap((id) => {
          const option = options.find((candidate) => candidate.id === id);
          return option === undefined ? [] : [option.label];
        });
        const custom = answer.answer?.trim() ?? "";
        answers.push({
          id: question.id,
          selected,
          ...(custom.length === 0 ? {} : { custom: custom.slice(0, ASK_MAX_CUSTOM_CHARS) }),
        });
        if (selected.length === 0 && custom.length === 0) {
          // Skip cancels the whole call, as the reference's cancel does.
          for (const rest of questions.slice(index + 1)) {
            answers.push({ id: rest.id, selected: [] });
          }
          break;
        }
      }
      const skipped = answers.every(
        (answer) => answer.selected.length === 0 && answer.custom === undefined,
      );
      const structuredOutput = { answers };
      const details = skipped
        ? { answers, error: "The reader did not answer the question." }
        : structuredOutput;
      return {
        output: textOutput(JSON.stringify(details)),
        structuredOutput,
        isError: skipped,
        details,
      };
    },
  });
}

/**
 * The reference's tolerant normalization (`ask-defs.ts:102-127`): trimmed ids and
 * text, a duplicate or empty id stops the whole call before anything is asked.
 */
function normalizeQuestions(args: AskInput): AskInput["questions"] | undefined {
  const seen = new Set<string>();
  const questions: AskInput["questions"] = [];
  for (const question of args.questions) {
    const id = question.id.trim();
    const text = question.question.trim();
    if (id.length === 0 || text.length === 0) return undefined;
    if (seen.has(id)) return undefined;
    if ((question.options?.length ?? 0) > ASK_MAX_OPTIONS) return undefined;
    seen.add(id);
    questions.push({ ...question, id, question: text });
  }
  return questions.length === 0 ? undefined : questions;
}

/** The tool's own schema, for tests that build an isolated registry. */
export { askSchema };
