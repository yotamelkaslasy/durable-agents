import type {
  FileReferenceCandidate,
  GitSummaryView,
  SessionReferenceCandidate,
  SkillContent,
  SkillListItem,
  WorkspaceTreeView,
} from "@durable-agents/contracts";
import { boundRoot, requireConversation } from "@durable-agents/host-session";
import { isSkillName } from "@durable-agents/host-skills";
import { browseDirectories } from "@durable-agents/host-workspace";
import type { Host } from "../host-contract.js";
import type { HostServices } from "./services.js";

type ProjectMethods = Pick<
  Host,
  | "workspaceTree"
  | "listFileReferences"
  | "listSessionReferences"
  | "gitChanges"
  | "listSkills"
  | "skillContent"
  | "browse"
  | "watchSession"
  | "loadEarlier"
>;

/**
 * The project-surface wire reads: the bound workspace tree, `@` file candidates,
 * skills and browse, plus checkout-aware git and the session's own open feed and
 * earlier-page request. Reads do not activate an agent; the cache owns any reuse.
 */
export function bindProjectWire(
  services: Pick<
    HostServices,
    | "runtime"
    | "context"
    | "sessions"
    | "view"
    | "presentation"
    | "feed"
    | "skills"
    | "resolveSession"
    | "dataDirReal"
  >,
): ProjectMethods {
  const {
    runtime,
    context,
    sessions,
    view,
    presentation,
    feed,
    skills,
    resolveSession,
    dataDirReal,
  } = services;

  /** One session's fixed cwd; undefined for a legacy session that states none. */
  const fixedCwd = async (id: string): Promise<string | undefined> => {
    const found = await requireConversation(runtime, context, String(resolveSession(id)));
    return boundRoot(runtime, found.id, context);
  };

  return {
    workspaceTree: async (id: string, path?: string): Promise<WorkspaceTreeView> =>
      view.workspaceTree(String(resolveSession(id)), path),
    listFileReferences: async (
      id: string,
      query: string,
      signal?: AbortSignal,
    ): Promise<readonly FileReferenceCandidate[]> =>
      view.listFileReferences(String(resolveSession(id)), query, signal),
    // The wire already carries the public session id the candidates are compared
    // against; the provider validates it through the store's identity map.
    listSessionReferences: async (
      id: string,
      query: string,
      signal?: AbortSignal,
    ): Promise<readonly SessionReferenceCandidate[]> =>
      sessions.listSessionReferences(id, query, signal),
    gitChanges: async (id: string): Promise<GitSummaryView> =>
      presentation.gitChanges(String(resolveSession(id))),
    /**
     * The composer's catalog: user-invocable skills only, sorted by name by the
     * registry. One host-owned Skills instance serves this read and the prompt section.
     */
    listSkills: async (id: string): Promise<readonly SkillListItem[]> => {
      const cwd = await fixedCwd(id);
      const snapshot = await skills.snapshot(cwd === undefined ? {} : { cwd });
      return snapshot.skills
        .filter((skill) => skill.invocation.userInvocable)
        .map((skill) => ({
          name: skill.name,
          description: skill.description,
          ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
          ...(skill.path === undefined ? {} : { path: skill.path }),
          modelInvocable: skill.invocation.modelInvocable,
        }));
    },
    /** One skill's full definition for the preview dialog; a miss is absent, not an error. */
    skillContent: async (id: string, name: string): Promise<SkillContent | undefined> => {
      if (!isSkillName(name)) return undefined;
      const cwd = await fixedCwd(id);
      const definition = await skills.get(name, cwd === undefined ? {} : { cwd });
      if (definition === undefined) return undefined;
      return {
        name: definition.name,
        description: definition.description,
        ...(definition.whenToUse === undefined ? {} : { whenToUse: definition.whenToUse }),
        ...(definition.path === undefined ? {} : { path: definition.path }),
        content: definition.content,
      };
    },
    browse: (path?: string) => browseDirectories(path, { denyInside: dataDirReal }),
    watchSession: (id: string, listener) => feed.watchSession(String(resolveSession(id)), listener),
    loadEarlier: (id: string) => feed.loadEarlier(String(resolveSession(id))),
  };
}
