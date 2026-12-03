import { createContext, useContext, useMemo, type ReactNode } from "react";

import { ConversationTargetRegistry } from "./registry.ts";
import type { ConversationTarget } from "./types.ts";

type ConversationContextValue = {
  readonly registry: ConversationTargetRegistry;
  readonly selectedId: string | null;
  readonly select: (id: string) => void;
};

const ConversationContext = createContext<ConversationContextValue | null>(null);

const NO_TARGETS: readonly ConversationTarget[] = [];
const noop = () => {};

/**
 * The one conversation composition seat. Controlled on purpose: the app owns the stored
 * preference (`client-store`'s `chat-view-store`), the provider only maps it through the
 * registry, and no module-level registry singleton exists.
 */
export function ConversationProvider({
  targets,
  selectedId = null,
  onSelect,
  children,
}: {
  readonly targets: readonly ConversationTarget[];
  readonly selectedId?: string | null;
  readonly onSelect: (id: string) => void;
  readonly children: ReactNode;
}) {
  const registry = useMemo(() => new ConversationTargetRegistry(targets), [targets]);
  const value = useMemo<ConversationContextValue>(
    () => ({ registry, selectedId, select: onSelect }),
    [registry, selectedId, onSelect],
  );
  return <ConversationContext.Provider value={value}>{children}</ConversationContext.Provider>;
}

/** The provider's value, or null when the surface is rendered without a conversation seat. */
export function useConversation(): ConversationContextValue | null {
  return useContext(ConversationContext);
}

/** The registered targets in strip order; empty without a provider. */
export function useConversationTargets(): readonly ConversationTarget[] {
  const conversation = useConversation();
  return conversation?.registry.list() ?? NO_TARGETS;
}

/** The target the stored preference resolves to; undefined without a provider. */
export function useActiveConversationTarget(): ConversationTarget | undefined {
  const conversation = useConversation();
  return conversation?.registry.resolve(conversation.selectedId);
}

/** Select a target; a no-op without a provider (a page rendered outside the seat). */
export function useSelectConversationTarget(): (id: string) => void {
  return useConversation()?.select ?? noop;
}
