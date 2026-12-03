import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { SessionSummary } from "@durable-agents/contracts";

import { CenteredSpinner } from "../../../components/centered-spinner.tsx";
import { useClient } from "../../../client.tsx";
import { ChatPanel } from "@durable-agents/client-chat";
import { ChatDirectoryPicker } from "../../../features/ai/ui/chat-directory-picker.tsx";
import { ChatWorkspaceChip } from "../../../features/ai/ui/chat-workspace-chip.tsx";
import { errorMessage } from "../../../lib/error-message.ts";
import styles from "./$sessionId.module.css";

/** The query the New Session action carries: an explicit blank state, never a redirect. */
export const NEW_SESSION_PARAM = "new";

/** The host's refusal copy when creating the workspace a picked folder names. */
const WORKSPACE_CREATE_REFUSED = "Could not add that workspace.";

/**
 * The newest listed session. The host lists sessions by creation time (ascending, ties
 * broken by public id), so the newest is the last one; this picks the maximum
 * explicitly rather than trusting an array position, because a UUID carries no order.
 */
export function newestSession(sessions: readonly SessionSummary[]): SessionSummary | undefined {
  let newest: SessionSummary | undefined;
  for (const session of sessions) {
    if (
      newest === undefined ||
      session.createdAt > newest.createdAt ||
      (session.createdAt === newest.createdAt && session.id.localeCompare(newest.id) > 0)
    ) {
      newest = session;
    }
  }
  return newest;
}

/**
 * The blank New Session state, upstream's staged workspace flow. A session's workspace is
 * fixed at creation and always comes from the durable registry, so this view creates one
 * only after the reader picks a row: the chip lists the registry rows (empty workspaces
 * included) and hands a folder outside them to the app's one browse picker, which first
 * creates the workspace and then the session in it. There is no unbound session and no
 * second bind step; the created session's address replaces this blank state.
 *
 * `/dashboard/chat` without the `new` query is a redirect into the newest session; the
 * explicit New Session action carries `?new=1` so it is never redirected away.
 */
export function ChatIndexPage() {
  const {
    link,
    runtimeReady,
    sessions,
    listed,
    workspaces,
    workspacesListed,
    error,
    createSession,
    createWorkspace,
  } = useClient();
  const runtimeAvailable = runtimeReady !== false;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const startNew = searchParams.get(NEW_SESSION_PARAM) === "1";
  const started = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const newest = newestSession(sessions);

  useEffect(() => {
    if (!listed || startNew || started.current) return;
    if (newest === undefined) return;
    started.current = true;
    void navigate(`/dashboard/chat/${newest.id}`, { replace: true });
  }, [listed, navigate, newest, startNew]);

  /** One directory read for the workspace picker; the picker owns its own browse copy. */
  async function browse(path?: string) {
    if (link === null || !runtimeAvailable) throw new Error("The host runtime is unavailable.");
    return link.browseDirectory(path);
  }

  /**
   * Creates the session in the chosen registry row and opens it. The navigate drops the
   * `?new=1` blank state: the real session's address is what replaces it, so a reload
   * never reopens a blank view over an existing session.
   */
  async function choose(workspaceId: string) {
    if (creating || !runtimeAvailable) return;
    setPickerOpen(false);
    setCreateError(null);
    setCreating(true);
    const id = await createSession(workspaceId);
    setCreating(false);
    if (id === null) return;
    await navigate(`/dashboard/chat/${id}`, { replace: true });
  }

  /**
   * `Choose folder…`: the picked path becomes a registry row first, then the session is
   * created in that row. Two calls on purpose — no session can exist outside the
   * registry, and an already-registered path returns its existing row.
   */
  async function chooseFolder(path: string) {
    if (creating || !runtimeAvailable) return;
    setPickerOpen(false);
    setCreateError(null);
    setCreating(true);
    try {
      const { workspace } = await createWorkspace(path);
      const id = await createSession(workspace.workspaceId);
      if (id === null) return;
      await navigate(`/dashboard/chat/${id}`, { replace: true });
    } catch (cause) {
      setCreateError(errorMessage(cause, WORKSPACE_CREATE_REFUSED));
    } finally {
      setCreating(false);
    }
  }

  // Both feeds hydrate before the blank state draws: the chip must never offer a
  // half-loaded registry, and the redirect must not race the session list.
  if (runtimeAvailable && (!listed || !workspacesListed || (!startNew && newest !== undefined))) {
    return (
      <div className={styles.sessionView}>
        <CenteredSpinner />
      </div>
    );
  }

  return (
    <div className={styles.sessionView}>
      {/* The blank hero: no session exists yet, so the composer stays disabled until the
          workspace chip creates one (the page's staged workspace flow). */}
      <ChatPanel
        composer={{
          text: "",
          onDraftChange: () => {},
          onSubmit: (event) => event.preventDefault(),
        }}
        chrome={{
          error: createError ?? error,
          disabled: true,
          heroAccessory: (
            <ChatWorkspaceChip
              workspaces={workspaces}
              disabled={link === null || !runtimeAvailable || creating}
              onChoose={(workspaceId) => void choose(workspaceId)}
              onBrowse={() => setPickerOpen(true)}
            />
          ),
          placeholder: runtimeAvailable
            ? "Choose a workspace to start"
            : "Host runtime unavailable",
        }}
      />
      <ChatDirectoryPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={(path) => void chooseFolder(path)}
        onBrowse={browse}
      />
    </div>
  );
}
export default ChatIndexPage;
