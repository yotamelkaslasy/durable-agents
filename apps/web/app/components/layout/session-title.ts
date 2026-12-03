import { useMatch } from "react-router";
import type {
  CheckoutView,
  GitSummaryView,
  JobOutputView,
  JobView,
  WorkspaceView,
} from "@durable-agents/contracts";

import { useClient } from "../../client.tsx";
import { useSessionChrome } from "../../features/ai/ui/session-chrome.tsx";
import { tabAttention, type TabAttention } from "./tab-title.ts";

export interface OpenSession {
  readonly sessionId: string | undefined;
  /**
   * The live chrome's blank fact: the session is still a centered hero. Undefined before the
   * page publishes its chrome for this session, which is not yet an active conversation either.
   */
  readonly blank: boolean | undefined;
  /** The live chrome's title while the session is open, else the directory row's. */
  readonly title: string | undefined;
  /**
   * The rail's attention facts, read from the same session list the rail draws, so
   * the document title and the dots can never disagree.
   */
  readonly attention: TabAttention;
  /** The session's fixed directory, or absent for a host row that recorded no cwd. */
  readonly workspace: WorkspaceView | undefined;
  /** The host-observed checkout, absent at the bound root. */
  readonly checkout?: CheckoutView;
  /** The effective checkout's working tree, or absent while the host has read nothing. */
  readonly git: GitSummaryView | undefined;
  /** Set when the host's git read failed; the header's chip states it. */
  readonly gitError: string | undefined;
  /** The session's recorded jobs, or absent while the host's registry holds none. */
  readonly jobs: JobView[] | undefined;
  /**
   * The page's stop path for the header's jobs popover, or undefined until the page
   * publishes its chrome for the session on screen.
   */
  readonly onStopJob: ((jobId: string) => Promise<boolean>) | undefined;
  /** The page's coordinate read path, published with the stop path. */
  readonly onReadJobOutput: ((jobId: string, from?: number) => Promise<JobOutputView>) | undefined;
}

/**
 * The session the address names, and the facts the header draws for it. Both the
 * header and the document title read this, so the two can never disagree about
 * which title is current.
 *
 * The two job callbacks ride the published chrome, which the page pins to one
 * identity per session (the route keeps them stable and the provider dedupes on the
 * facts), so every consumer of this hook sees the same function identity for as long
 * as the session is open.
 */
export function useOpenSession(): OpenSession {
  const sessionId = useMatch("/dashboard/chat/:sessionId")?.params.sessionId;
  const { sessions } = useClient();
  const { chrome } = useSessionChrome();
  const live = chrome !== null && chrome.id === sessionId ? chrome : undefined;
  const title =
    live !== undefined ? live.title : sessions.find((session) => session.id === sessionId)?.title;
  return {
    sessionId,
    blank: live?.blank,
    title,
    attention: tabAttention(sessions),
    workspace: live?.workspace,
    ...(live?.checkout === undefined ? {} : { checkout: live.checkout }),
    git: live?.git,
    gitError: live?.gitError,
    jobs: live?.jobs,
    onStopJob: live?.onStopJob,
    onReadJobOutput: live?.onReadJobOutput,
  };
}
