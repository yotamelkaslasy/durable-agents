import type { OpenHostOptions } from "../host-contract.js";
import type { HostSettingsStore } from "../host-settings.js";
import {
  createFileSystemAgentDefinitions,
  type AgentDefinitions,
} from "@durable-agents/host-agent-definitions";
import { createConfiguredLsp, type ConfiguredLsp } from "@durable-agents/host-lsp";
import type { PlanModePolicyMirror } from "@durable-agents/host-plan";
import { createFileSystemSkills, runSkillCurator, type Skills } from "@durable-agents/host-skills";
import { createPromptRegistry } from "@durable-agents/host-system-prompt";
import {
  AgentIdentityMirror,
  registerAgentIdentityContext,
  registerWebSurfaceContext,
  registerWorkingDirectoryContext,
  WorkingDirectoryMirror,
} from "@durable-agents/host-session";
import {
  registerHostPromptContent,
  registerImplementationCheckoutContext,
} from "../host-prompt.js";
import { resolveImplementationRoot } from "../implementation-root.js";
import { SettingsError } from "../host-settings.js";

/** The capability providers one host composes: skills, agent definitions, servers, prompts. */
export interface HostToolStack {
  readonly skills: Skills;
  /** The declarative subagent-definition registry the spawn tool reads. */
  readonly agentDefinitions: AgentDefinitions;
  /** The navigation seam, present only when at least one server is configured at open. */
  readonly lsp: ConfiguredLsp["service"] | undefined;
  readonly lspStack: ConfiguredLsp;
  readonly prompt: ReturnType<typeof createPromptRegistry>;
  readonly directoryMirror: WorkingDirectoryMirror;
  readonly identityMirror: AgentIdentityMirror;
}

export interface HostToolStackDeps {
  readonly options: OpenHostOptions;
  readonly hostSettings: HostSettingsStore;
  /** The configured page origin the runtime context names, or undefined for no fact. */
  readonly pageUrl: string | undefined;
  /** The plan-mode provider's sync projection; the app prompt content renders its policy. */
  readonly planPolicy: PlanModePolicyMirror;
}

/**
 * Composes the read-only capability providers a host owns: the skills root read, the
 * language-server seam and the one server `settings.lsp.vtsls` names, and the one prompt
 * registry the app content is registered on. A malformed `vtsls` object is a
 * configuration failure and fails host open naming the section; a configured but
 * missing executable only fails the first matching query.
 *
 * The deterministic skill-curator pass runs here, before open returns: it is a root
 * listing and one sidecar write, and awaiting it keeps the data directory consistent
 * with the moment the host is usable (a detached pass could write while a caller
 * tears the directory down). A failure is reported through the host's channel and
 * never fails the open.
 */
export async function openToolStack(deps: HostToolStackDeps): Promise<HostToolStack> {
  const { options, hostSettings } = deps;
  // The skill capability's one provider for this host. Discovery is a host read: the
  // session jail cannot see the user-level roots, while the project root is the
  // session's fixed cwd. There is no watcher, so there is nothing to close. Upstream's
  // Cordis registry, presets and scopes are not ported (the skills plan's deviations).
  const skills = createFileSystemSkills({
    dataDir: options.dataDir,
    ...(options.skillRoots?.userAgentsHome === undefined
      ? {}
      : { userAgentsHome: options.skillRoots.userAgentsHome }),
    ...(options.skillRoots?.dataDirSkillsDir === undefined
      ? {}
      : { dataDirSkillsDir: options.skillRoots.dataDirSkillsDir }),
  });
  // The declarative subagent-definition provider for this host: the session workspace's
  // .agents/agents root (supplied per lookup as the spawn call's cwd) and the shared agents
  // home's agents/ child. Discovery is a host read like skills, with no watcher; a malformed
  // definition warns and is skipped, never failing a host open.
  const agentDefinitions = createFileSystemAgentDefinitions({
    ...(options.skillRoots?.userAgentsHome === undefined
      ? {}
      : { userAgentsHome: options.skillRoots.userAgentsHome }),
  });
  // One deterministic curator pass at host open: a skill unused past the stale window
  // is marked stale, one unused past the archive window moves under `.archive`, and
  // pinned entries never move. Awaited so the data directory is settled when open
  // returns; a failure is reported and never fails the open.
  try {
    await runSkillCurator({
      policy: {
        dataDir: options.dataDir,
        ...(options.skillRoots?.userAgentsHome === undefined
          ? {}
          : { userAgentsHome: options.skillRoots.userAgentsHome }),
        ...(options.skillRoots?.dataDirSkillsDir === undefined
          ? {}
          : { dataDirSkillsDir: options.skillRoots.dataDirSkillsDir }),
      },
    });
  } catch (error) {
    deps.options.onReport?.(error);
  }
  // The LSP capability's one seam and the one server configured in settings. Creation
  // validates the entry (a malformed object or invalid extension map fails host open, like
  // any other invalid setting) while a missing executable only fails the first matching
  // query. The configured stack owns the backend and its teardown.
  const lspConfig = hostSettings.current().lsp.vtsls;
  let lspStack: ConfiguredLsp;
  try {
    lspStack = createConfiguredLsp(lspConfig);
  } catch (error) {
    throw new SettingsError(
      `settings.lsp.vtsls: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  // The host-owned prompt registry: the ordered section slots and dynamic contexts Pi's
  // carrier and the required-context guard render from. The app-owned identity/persona/GUI
  // content and the Web GUI URL fact are registered here (host policy); the tool guidance is
  // registered by createHostTools, and the carrier itself is one of the extensions it returns.
  const prompt = createPromptRegistry();
  const directoryMirror = new WorkingDirectoryMirror();
  registerWorkingDirectoryContext(prompt, (sessionId) => directoryMirror.get(sessionId));
  // The checkout this host runs from: the root a model needs to read or change the
  // application it is running as. Absent outside a checkout, where it renders away.
  registerImplementationCheckoutContext(prompt, resolveImplementationRoot());
  // The session's name, parent and remaining depth; the host primes this mirror from the
  // durable header and the child descriptor before every assembly.
  const identityMirror = new AgentIdentityMirror();
  registerAgentIdentityContext(prompt, (sessionId) => identityMirror.get(sessionId));
  // The page origin is configuration: this host serves no page, so nothing here follows a
  // connection. `main.ts` supplies the URL its run mode advertises.
  registerHostPromptContent(prompt, deps.pageUrl, deps.planPolicy);
  registerWebSurfaceContext(prompt, deps.pageUrl);
  // A host with no configured server must not advertise an `lsp` tool whose every query would
  // fail LSP_UNAVAILABLE. The stack stays composed (Settings can configure the server later);
  // only the model-facing seam is withheld until the next host open installs a tool over it.
  return {
    skills,
    agentDefinitions,
    lsp: lspStack.hasBackend() ? lspStack.service : undefined,
    lspStack,
    prompt,
    directoryMirror,
    identityMirror,
  };
}
