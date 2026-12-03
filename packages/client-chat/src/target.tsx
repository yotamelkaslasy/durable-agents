import type {
  ConversationPaneProps,
  ConversationTarget,
} from "@durable-agents/client-conversation";

import { ChatMessageList } from "./ui/chat-message-list.tsx";

/** The default, in-flow pane: the transcript inside the conversation scrollport. */
function ChatPane(pane: ConversationPaneProps) {
  return (
    <ChatMessageList
      entries={pane.entries}
      running={pane.running}
      {...(pane.loadingHistory ? { loadingHistory: true } : {})}
      {...(pane.hasMoreEarlier ? { hasMoreEarlier: true } : {})}
      {...(pane.loadingEarlier ? { loadingEarlier: true } : {})}
      {...(pane.onLoadEarlier === undefined ? {} : { onLoadEarlier: pane.onLoadEarlier })}
      turnOffset={pane.turnOffset}
      {...(pane.turns === undefined ? {} : { turns: pane.turns })}
      {...(pane.commands === undefined ? {} : { commands: pane.commands })}
      {...(pane.requestRetries === undefined ? {} : { requestRetries: pane.requestRetries })}
      {...(pane.onOpenSkill === undefined ? {} : { onOpenSkill: pane.onOpenSkill })}
      {...(pane.onBranch === undefined ? {} : { onBranch: pane.onBranch })}
      {...(pane.conversationId === undefined ? {} : { conversationId: pane.conversationId })}
      {...(pane.mode === undefined ? {} : { mode: pane.mode })}
      {...(pane.collapseTiming === undefined ? {} : { collapseTiming: pane.collapseTiming })}
      {...(pane.pendingTranscriptSubmit ? { pendingTranscriptSubmit: true } : {})}
      {...(pane.foldedReplies === undefined ? {} : { foldedReplies: pane.foldedReplies })}
      {...(pane.pendingRunFooter === undefined ? {} : { pendingRunFooter: pane.pendingRunFooter })}
      {...(pane.runFailure === undefined ? {} : { runFailure: pane.runFailure })}
      {...(pane.onContinue === undefined ? {} : { onContinue: pane.onContinue })}
    />
  );
}

/**
 * The Chat target: the default, in-flow pane. The transcript and the measured composer
 * seat share the one scrollport, so the panel keeps the seat sticky and in flow.
 */
export const CHAT_TARGET: ConversationTarget = {
  id: "chat",
  label: "Chat",
  order: 0,
  layout: "in-flow",
  Pane: ChatPane,
};
