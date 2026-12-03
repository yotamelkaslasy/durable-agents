import type { SessionSummary } from "@durable-agents/contracts";

/**
 * Every descendant of one session, at any depth, each visited once. A fork and a subagent
 * both name their creator in `parentId`, so one walk serves both; `include` narrows it to
 * one family. A damaged header chain that names a loop is walked once rather than followed
 * forever, and the root is never returned even when it names itself.
 */
export function sessionDescendants(
  summaries: readonly SessionSummary[],
  rootId: string,
  include: (summary: SessionSummary) => boolean = () => true,
): readonly SessionSummary[] {
  const childrenOf = new Map<string, SessionSummary[]>();
  for (const summary of summaries) {
    if (summary.parentId === undefined || !include(summary)) continue;
    const siblings = childrenOf.get(summary.parentId) ?? [];
    siblings.push(summary);
    childrenOf.set(summary.parentId, siblings);
  }
  const descendants: SessionSummary[] = [];
  const visited = new Set<string>([rootId]);
  const pending = [rootId];
  while (pending.length > 0) {
    const parentId = pending.shift() as string;
    for (const child of childrenOf.get(parentId) ?? []) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      descendants.push(child);
      pending.push(child.id);
    }
  }
  return descendants;
}

/**
 * One delete's sessions in the order a purge should walk them: every descendant before the
 * session it descends from, the named session last. Breadth-first order reversed gives that
 * for free — a child is always enqueued after its parent — so each purge is independent of
 * the ones before it.
 */
export function lineageDeleteOrder(
  summaries: readonly SessionSummary[],
  rootId: string,
): readonly string[] {
  const descendants = sessionDescendants(summaries, rootId);
  return [...descendants.map((summary) => summary.id).reverse(), rootId];
}
