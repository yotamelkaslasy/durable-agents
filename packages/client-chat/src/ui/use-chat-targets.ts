import { useEffect, useState } from "react";
import type { SessionModel } from "@durable-agents/contracts";
import {
  DEFAULT_CONVERSATION_TARGET_ID,
  useActiveConversationTarget,
  useConversationTargets,
  type ConversationTarget,
} from "@durable-agents/client-conversation";
import { CHAT_TARGET } from "../target.tsx";

/** A panel rendered without a conversation provider composes the Chat target alone. */
const FALLBACK_TARGETS = [CHAT_TARGET];

/** The shell's one phase, decided here and nowhere else. */
type ChatPhase = "settling" | "hero" | "active";

export type ChatTargetFacts = {
  readonly settling: boolean;
  readonly hero: boolean;
  readonly phase: ChatPhase;
  readonly roster: readonly ConversationTarget[];
  readonly defaultTarget: ConversationTarget | undefined;
  readonly target: ConversationTarget | undefined;
  readonly overlay: boolean;
  /** The mounted pane's host id (`data-chat-view-host`). */
  readonly viewId: string;
  readonly visitedTargets: readonly string[];
};

export type ChatTargetsInput = {
  readonly model: SessionModel | null | undefined;
  readonly error: string | null;
  readonly blank: boolean;
};

export function useChatTargets({ model, error, blank }: ChatTargetsInput): ChatTargetFacts {
  // The shell's one phase, decided here and nowhere else. `settling` is a
  // session whose first snapshot has not arrived: the host publishes `model:
  // null` only before that snapshot, so whether the seat belongs centered or
  // docked is unknowable, and the seat stays mounted but hidden rather than
  // flashing a layout (chat-composer-stack.module.css). A reported failure is a resolved
  // state — it lands on the hero so the sentence stays readable — and a caller
  // with no session record at all (`model` absent) is the blank hero.
  const settling = model === null && error === null;
  const hero = !settling && (model === undefined || blank);
  const phase = settling ? "settling" : hero ? "hero" : "active";
  // The header's target strip and this panel read the one conversation provider.
  // A hero or settling session has no transcript to leave, so it reads the default
  // target — the stored preference only chooses once a transcript exists (the
  // reference's own degradation). The layout ("in-flow" | "overlay") is the target
  // definition's, never a hard-coded id.
  const targets = useConversationTargets();
  const activeTarget = useActiveConversationTarget();
  const roster = targets.length > 0 ? targets : FALLBACK_TARGETS;
  // The named default, not the first array position: a target ordered below Chat must
  // not change which pane a hero/settling session reads.
  const defaultTarget =
    roster.find((entry) => entry.id === DEFAULT_CONVERSATION_TARGET_ID) ?? roster[0];
  const target = !hero && !settling ? (activeTarget ?? defaultTarget) : defaultTarget;
  const overlay = target?.layout === "overlay";
  const viewId = target?.id ?? "chat";
  // A target's pane mounts on first visit and then stays: the default target is
  // the pane that must survive a switch (scrollport, subscriptions), while a
  // never-visited overlay would only double the reading DOM.
  /* oxlint-disable react-hooks/set-state-in-effect -- the reference keeps the visited
     pane mounted, and the visit lands through the conversation provider, so this
     effect is the sync point between that selection and the pane's mount. */
  const [visitedTargets, setVisitedTargets] = useState<readonly string[]>(() =>
    defaultTarget === undefined ? [] : [defaultTarget.id],
  );
  useEffect(() => {
    if (target === undefined || visitedTargets.includes(target.id)) return;
    setVisitedTargets((current) => [...current, target.id]);
  }, [target, visitedTargets]);

  return {
    settling,
    hero,
    phase,
    roster,
    defaultTarget,
    target,
    overlay,
    viewId,
    visitedTargets,
  };
}
