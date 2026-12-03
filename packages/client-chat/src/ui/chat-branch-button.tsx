import {
  IconBranchRegular,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@durable-agents/ui-primitives";
import styles from "./chat-branch-button.module.css";

export type ChatBranchButtonProps = {
  /** The control's accessible name, so each row says which boundary it branches from. */
  label: string;
  /** The tooltip's own line; it never repeats the full accessible name. */
  hint: string;
  /** Forks the session at this row's committed entry. */
  onBranch: () => void;
};

/**
 * The one fork control a transcript action row can carry: the branch glyph with the copy
 * button's hit target and hover wash. It is rendered only when the caller can fork, so a
 * read-only transcript keeps its action row exactly.
 */
export function ChatBranchButton({ label, hint, onBranch }: ChatBranchButtonProps) {
  return (
    <TooltipProvider delay={300}>
      <Tooltip>
        <TooltipTrigger
          delay={0}
          type="button"
          aria-label={label}
          className={styles.branchButton}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onBranch();
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <IconBranchRegular className={styles.branchIcon} />
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
