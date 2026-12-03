import { Type } from "typebox";

/** One selectable answer on a question card. */
export interface QuestionOptionView {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

/** One question the model asked, waiting for the reader's answer. */
export interface QuestionView {
  readonly id: string;
  readonly prompt: string;
  /** Short heading, such as "Confirm". Absent when the model wrote none. */
  readonly header?: string;
  readonly options: QuestionOptionView[];
  /** True when the reader may choose more than one option. */
  readonly multiple: boolean;
  /** True when the card also accepts the reader's own free-text answer. */
  readonly ownAnswer?: boolean;
  /** 1-based position of this question in the call's own list. */
  readonly index?: number;
  /** How many questions the call asked. Absent when the host did not record a list. */
  readonly total?: number;
  /** Supporting text rendered with the question but kept out of the option labels. */
  readonly detail?: string;
}

export const QuestionViewSchema = Type.Object({
  id: Type.String(),
  prompt: Type.String(),
  /** Short heading. Absent when the model wrote none. */
  header: Type.Optional(Type.String()),
  options: Type.Array(
    Type.Object({
      id: Type.String(),
      label: Type.String(),
      description: Type.Optional(Type.String()),
    }),
  ),
  /** True when the reader may choose more than one option. */
  multiple: Type.Boolean(),
  /** True when the card also accepts the reader's own free-text answer. */
  ownAnswer: Type.Optional(Type.Boolean()),
  /** 1-based position of this question in the call's own list. */
  index: Type.Optional(Type.Number()),
  /** How many questions the call asked. */
  total: Type.Optional(Type.Number()),
  /** Supporting text rendered with the question but kept out of the option labels. */
  detail: Type.Optional(Type.String()),
});
