import { useCallback } from "react";
import {
  referenceItemsFromCandidates,
  referenceItemsFromSessions,
  type ReferenceCompletionItem,
} from "@durable-agents/client-chat";

import type { useClient } from "../../../client.tsx";

/**
 * The connected reads the `@` menu needs, named structurally: the app seam (`client.tsx`)
 * stays the only module that imports the browser connection package.
 */
type SessionReferencesLink = Pick<
  NonNullable<ReturnType<typeof useClient>["link"]>,
  "loadFileReferences" | "loadSessionReferences"
>;

/** The route state the `@` menu's read needs. */
type SessionReferencesOptions = {
  readonly sessionId: string | undefined;
  readonly link: SessionReferencesLink | null;
};

/**
 * The `@` menu's one read: the host's two ranked candidate lists merged under one signal.
 * Files lead, then direct subagents, then other sessions (upstream's deterministic order). A
 * quoted `@"…` token can only name a path, so it reads files alone — upstream likewise skips its
 * session-reference lookup for a quoted token. A read that fails contributes no rows; both
 * failing is the menu's error footer. The autocomplete owns the pending/stale/cancel
 * behaviour, and the signal it passes cancels a superseded read.
 * @param options - the open session and the connected client.
 * @returns the resolver the composer hands to the reference autocomplete.
 */
export function useSessionReferences({ sessionId, link }: SessionReferencesOptions) {
  return useCallback(
    async (
      query: string,
      signal: AbortSignal,
      quoted: boolean,
    ): Promise<ReferenceCompletionItem[]> => {
      if (sessionId === undefined || link === null) return [];
      const fileRead = link.loadFileReferences(sessionId, query, signal);
      if (quoted) {
        const files = await fileRead;
        if (files.status === "failed") throw files.cause;
        return files.status === "ok" ? referenceItemsFromCandidates(files.value) : [];
      }
      const [files, sessions] = await Promise.all([
        fileRead,
        link.loadSessionReferences(sessionId, query, signal),
      ]);
      if (files.status === "failed" && sessions.status === "failed") throw files.cause;
      const fileRows = files.status === "ok" ? referenceItemsFromCandidates(files.value) : [];
      const sessionRows =
        sessions.status === "ok" ? referenceItemsFromSessions(sessions.value) : [];
      return [
        ...fileRows,
        ...sessionRows.filter((row) => row.section === "Subagents"),
        ...sessionRows.filter((row) => row.section !== "Subagents"),
      ];
    },
    [sessionId, link],
  );
}
