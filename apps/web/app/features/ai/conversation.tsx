import { useEffect, type ReactNode } from "react";

import { CHAT_TARGET } from "@durable-agents/client-chat";
import { ConversationProvider } from "@durable-agents/client-conversation";
import { useChatViewStore } from "@durable-agents/client-store";
import { TRAJECTORY_TARGET } from "@durable-agents/client-trajectory";

/** The app's one target roster, in strip order (ordering is the registry's, not this array's). */
const TARGETS = [CHAT_TARGET, TRAJECTORY_TARGET] as const;

/**
 * The conversation composition seat: the app owns the stored target preference
 * (`chat-view-store`), the provider maps it through the registry, and both the header strip
 * and the panel read the one provider. Hydration happens on mount so the server and the
 * first client render agree on the default target.
 */
export function ConversationSeat({ children }: { readonly children: ReactNode }) {
  const view = useChatViewStore((state) => state.view);
  const hasHydrated = useChatViewStore((state) => state.hasHydrated);
  const hydrate = useChatViewStore((state) => state.hydrate);
  const selectView = useChatViewStore((state) => state.selectView);

  useEffect(() => {
    if (!hasHydrated) hydrate();
  }, [hasHydrated, hydrate]);

  return (
    <ConversationProvider targets={TARGETS} selectedId={view} onSelect={selectView}>
      {children}
    </ConversationProvider>
  );
}
