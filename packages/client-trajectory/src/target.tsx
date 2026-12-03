import type {
  ConversationPaneProps,
  ConversationTarget,
} from "@durable-agents/client-conversation";

import { ChatTrajectoryView } from "./chat-trajectory-view.tsx";
import { TRAJECTORY_VIEW_ID } from "./ids.ts";

/** The overlay pane: the trajectory's own toolbar, ledger and inspector. */
function TrajectoryPane(pane: ConversationPaneProps) {
  return (
    <ChatTrajectoryView
      entries={pane.entries}
      running={pane.running}
      loadingHistory={pane.loadingHistory}
      hasMoreEarlier={pane.hasMoreEarlier}
      loadingEarlier={pane.loadingEarlier}
      {...(pane.onLoadEarlier === undefined ? {} : { onLoadEarlier: pane.onLoadEarlier })}
      turns={pane.turns}
      turnOffset={pane.turnOffset}
      commands={pane.commands}
      compactionRequests={pane.compactionRequests}
      requests={pane.requests}
      promptSnapshots={pane.promptSnapshots}
      usage={pane.usage}
      conversationId={pane.conversationId}
      {...(pane.runFailure === undefined ? {} : { runFailure: pane.runFailure })}
    />
  );
}

/**
 * The trajectory target: an overlay-layout pane that owns its own scrollers, so the
 * conversation panel turns the composer seat into the measured overlay instead of the
 * in-flow Chat seat. The panel reads the layout from this definition, never from the id.
 */
export const TRAJECTORY_TARGET: ConversationTarget = {
  id: TRAJECTORY_VIEW_ID,
  label: "Trajectory",
  order: 10,
  layout: "overlay",
  Pane: TrajectoryPane,
};
