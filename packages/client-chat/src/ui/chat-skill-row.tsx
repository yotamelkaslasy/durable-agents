import type { ToolCallView } from "@durable-agents/contracts";
import {
  SKILL_INSTRUCTIONS_LABEL,
  SKILL_ROW_PREPARING,
  SKILL_ROW_TITLE,
  SKILL_TOOL_NAME,
  skillRowModel,
  statusFor,
} from "@durable-agents/client-tools";
import { IconLayersRegular } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { ChatAccordion } from "./chat-accordion.tsx";
import styles from "./chat-skill-row.module.css";

/**
 * The dedicated Skill transcript row, ported from upstream's
 * `packages/client/ui-skill/src/client/SkillRow.tsx:97-173` into this repo's transcript row
 * seat.
 *
 * **The seat.** Upstream dispatches a keyed `tool.call.toolview` slot by wire tool name, and the
 * `skill` entry replaces the generic tool row. This repo has no plugin/keyed-toolview system,
 * so the route is one branch in `chat-tool-call-row.tsx` (the row file that owns per-call
 * anatomy) before the generic row mounts; the model derives the facts in
 * `@durable-agents/client-tools`. The collapse chrome is the local `ChatAccordion`, whose
 * geometry is already the ported upstream disclosure row (24px line, 16px leading box, 14px glyph,
 * 6px gap, hover glyph -> caret, 100ms colour transitions); the skill sheet therefore carries
 * only the summary line's own pieces and the Instructions card.
 *
 * **Named deviation (plan §7 / deviation 9).** The Inspect pill is omitted — the trajectory
 * owns inspection — and there is no i18n layer, so the copy is upstream's English dictionary
 * inlined in the model module. The preparing sentence replaces upstream's shimmering title because
 * this sheet has no shimmer primitive.
 */

/** No upstream `IconSkillOutlineRegular` exists on this sheet; layers is the nearest reusable-instructions shape. */
const SKILL_ICON = <IconLayersRegular />;

type ChatSkillRowProps = {
  readonly tool: ToolCallView;
  /** Forwarded to the disclosure store so a mode change can restore the reader's own toggle. */
  readonly persistKey?: string | undefined;
};

/** The collapsed summary: `Skill · name`, or the preparing sentence while arguments stream. */
function SkillTrigger({ model }: { readonly model: ReturnType<typeof skillRowModel> }) {
  if (model.state === "preparing") {
    return <span className={styles.title}>{SKILL_ROW_PREPARING}</span>;
  }
  return (
    <>
      <span className={styles.title}>{SKILL_ROW_TITLE}</span>
      <span className={styles.separator} aria-hidden="true" />
      <span
        className={cn(
          styles.summary,
          model.isError
            ? styles.errorSummary
            : model.state === "stopped"
              ? styles.stoppedSummary
              : null,
        )}
        title={model.summary}
      >
        {model.summary}
      </span>
    </>
  );
}

/** The disclosure body: the recorded `<skill_content>` text in the bounded Instructions card. */
function SkillInstructions({ model }: { readonly model: ReturnType<typeof skillRowModel> }) {
  return (
    <section className={styles.instructionsCard} aria-label={SKILL_INSTRUCTIONS_LABEL}>
      <div className={styles.instructionsHeader}>{SKILL_INSTRUCTIONS_LABEL}</div>
      <pre className={styles.instructions} {...(model.isError ? { "data-error": "" } : {})}>
        {model.output}
      </pre>
    </section>
  );
}

/**
 * Render one `skill` tool call as its accent summary and instructions disclosure.
 * @param props - the committed call and the optional disclosure-store key.
 * @returns the dedicated skill row.
 */
export function ChatSkillRow({ tool, persistKey }: ChatSkillRowProps) {
  const model = skillRowModel(tool);
  const status = statusFor(tool.rowState, tool.outcome);
  const trigger = <SkillTrigger model={model} />;
  return (
    <div
      className={styles.card}
      data-tool={SKILL_TOOL_NAME}
      data-skill-row=""
      data-skill-state={model.state}
      data-state={status.tone}
      data-tool-state={tool.rowState}
    >
      {model.expandable ? (
        <ChatAccordion
          {...(persistKey === undefined ? {} : { persistKey })}
          icon={SKILL_ICON}
          trigger={trigger}
        >
          <SkillInstructions model={model} />
        </ChatAccordion>
      ) : (
        // Upstream renders a non-expandable row as a plain summary line: no button, no caret, and
        // no disclosure body. The leading box and gap mirror the accordion's own geometry.
        <div className={styles.row}>
          <span className={styles.leading} aria-hidden="true">
            {SKILL_ICON}
          </span>
          <span className={styles.content}>{trigger}</span>
        </div>
      )}
      {model.announcement === null ? null : (
        <span className="daSrOnly" role="status">
          {model.announcement}
        </span>
      )}
    </div>
  );
}
