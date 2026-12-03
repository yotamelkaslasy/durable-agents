import type { SkillContent } from "@durable-agents/contracts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@durable-agents/ui-primitives";

import { ChatMarkdown } from "./chat-markdown.tsx";
import styles from "./chat-skill-preview.module.css";

/**
 * The composer's skill preview: the full definition a bubble chip opens. Upstream presents a
 * skill by opening its SKILL.md as a right-sidebar document resource; this repo has no
 * document-resource surface, so the named deviation is one Dialog carrying the same facts —
 * the name, the description and routing guidance, the instruction body as rendered
 * markdown, and the definition's path (plan §6, deviation 9).
 *
 * The component is presentational: the app owns the read ("loadSkillContent"), the open
 * state, and the failure sentence, so a dialog with no definition yet is a state this
 * surface renders honestly instead of fetching on its own.
 */

type ChatSkillPreviewProps = {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The loaded definition; undefined while loading or when the host no longer knows it. */
  readonly skill: SkillContent | undefined;
  readonly loading?: boolean;
  /** The app's own failure sentence; absent while the read is fine. */
  readonly error?: string | null;
};

/**
 * Render one skill definition in the transcript's dialog seat.
 * @param props - the open state, the loaded definition, and the read's own state.
 * @returns the dialog while open, with an explicit loading, missing, or failure branch.
 */
export function ChatSkillPreview({
  open,
  onOpenChange,
  skill,
  loading = false,
  error = null,
}: ChatSkillPreviewProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent closeLabel="Close" className={styles.content} data-skill-preview="">
        <DialogHeader>
          <DialogTitle data-skill-preview-title="">
            {skill === undefined ? "Skill" : "/" + skill.name}
          </DialogTitle>
          {skill === undefined ? null : <DialogDescription>{skill.description}</DialogDescription>}
        </DialogHeader>
        {error !== null ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : loading ? (
          <p role="status" className={styles.note}>
            Loading skill…
          </p>
        ) : skill === undefined ? (
          <p role="status" className={styles.note}>
            This skill is no longer available.
          </p>
        ) : (
          <>
            <div className={styles.meta}>
              {skill.whenToUse === undefined ? null : (
                <p className={styles.whenToUse} data-skill-preview-when="">
                  <span className={styles.label}>Use when</span> {skill.whenToUse}
                </p>
              )}
              {skill.path === undefined ? null : (
                <code className={styles.path} data-skill-preview-path="">
                  {skill.path}
                </code>
              )}
            </div>
            <div className={styles.body} data-skill-preview-body="">
              <ChatMarkdown text={skill.content} caret={false} />
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
