import type { PromptRegistry } from "@durable-agents/host-system-prompt";
import { PLAN_MODE_INSTRUCTION, type PlanModePolicyMirror } from "@durable-agents/host-plan";

/**
 * The app-owned model-facing prompt content: the harness identity, the deployment persona,
 * the plan-mode policy and the Web-GUI orientation section.
 *
 * Upstream keeps the identity in its core system-prompt package, the plan policy in its
 * plan-mode package and the persona/web-surface text in deployment composition; this host
 * has one app, so the product facts live in the app composition root while
 * `@durable-agents/host-system-prompt` owns the order slots and the rendering contract.
 * The policy text itself is `@durable-agents/host-plan`'s: the package owns the durable mode
 * document, so it owns the words the model reads while the mode is on.
 * The GUI URL itself is a runtime-context fact owned by `@durable-agents/host-session`
 * (`registerWebSurfaceContext`), never a system-prompt section value.
 */

/** The harness identity opener (user decision U4, adapted from upstream's core identity sentence). */
const HARNESS_IDENTITY = "You are an AI agent powered by durable-agents.";

/** The deployment persona; `{{model}}` is the host-registered prompt variable (session model id). */
const PERSONA_PREFIX = "You are a coding agent powered by the {{model}} model.";

/**
 * The Web-GUI orientation section. The first three sentences are upstream's model-facing copy; the rest
 * is the local adaptation (the page is a separate app over Chord, the host serves no page) with the
 * process-specific URL deliberately left to the runtime context so the cached prefix never carries it.
 */
const APP_WEB_SURFACE = [
  "You are interacting with the user through the durable-agents Web GUI whose URL the runtime context names.",
  'When the user refers to "this page", "this GUI", or "this app" without naming another target, they mean this GUI.',
  "The browser provides no implicit DOM, route, or screenshot context.",
  "The page is served by its own web server and talks to this host over the local Chord WebSocket; the host owns the data directory and serves no page itself.",
  "Do not start a replacement server unless the user asks; if one is needed, use a managed background job and verify its exact URL.",
].join(" ");

/**
 * The delegated child's fixed-scope statement, ported from upstream's SUBAGENT_DELEGATION context
 * (packages/subagent/subagent/src/child-agent.ts). A runtime context, not a
 * system-prompt section, so the deployment prompt stays uniform across parents and children.
 */
/** The runtime-context name of the checkout this host runs from. */
export const IMPLEMENTATION_CHECKOUT_CONTEXT_NAME = "implementation:checkout";

/**
 * The implementation-checkout line. The path is JSON-quoted like the working directory so
 * a directory containing spaces or brace syntax stays unambiguous; `interpolate: false`
 * keeps it literal. A packaged install has no checkout, so the section renders away.
 */
export function registerImplementationCheckoutContext(
  prompt: PromptRegistry,
  root: string | undefined,
): () => void {
  return prompt.context({
    name: IMPLEMENTATION_CHECKOUT_CONTEXT_NAME,
    order: prompt.getContextOrder("IMPLEMENTATION_CHECKOUT"),
    interpolate: false,
    text:
      root === undefined || root === ""
        ? ""
        : `Current durable-agents implementation checkout: ${JSON.stringify(root)}.`,
  });
}

const SUBAGENT_DELEGATION_CONTEXT =
  "You are a delegated subagent: your permission scope was fixed when you were started and " +
  "cannot be widened from inside this session — operations that require approval are rejected " +
  "automatically. When the task needs access beyond that scope, do not retry the denied " +
  "operation; state the limitation in your reply so the delegating agent can handle it.";

/**
 * Register the delegated-child context. The predicate reads the host's subagent set, populated
 * at open from the durable lineage and at every child creation, so the context follows the
 * session's own facts rather than a caller's guess.
 */
export function registerSubagentDelegationContext(
  prompt: PromptRegistry,
  isSubagent: (sessionId: string) => boolean,
): () => void {
  return prompt.context({
    name: "subagent:delegation",
    order: prompt.getContextOrder("SUBAGENT_DELEGATION"),
    interpolate: false,
    text: (input) => (isSubagent(input.sessionId) ? SUBAGENT_DELEGATION_CONTEXT : ""),
  });
}

/**
 * Register the app-owned prompt content into the one prompt registry, before the Pi carrier is
 * created (the carrier's section list is fixed at creation).
 *
 * @param prompt the host's prompt registry
 * @param webUrl the configured page origin, or undefined when the run mode names none
 * @param planPolicy the plan-mode provider's sync projection: the section renders the
 *   package's policy text while the session's mode is on and nothing while it is off
 */
export function registerHostPromptContent(
  prompt: PromptRegistry,
  webUrl: string | undefined,
  planPolicy: PlanModePolicyMirror,
): void {
  // The persona template interpolates the session's selected model id (upstream registers the same
  // `model` variable from its agent loop). pi-durable fails a request with no model before it
  // renders sections, so the strict render only runs when a value exists.
  prompt.variable("model", (input) => input.model?.modelId);
  prompt.section({
    name: "harness-identity",
    order: prompt.getSectionOrder("HARNESS_IDENTITY"),
    text: HARNESS_IDENTITY,
    interpolate: false,
  });
  prompt.section({
    name: "deployment-persona-prefix",
    order: prompt.getSectionOrder("DEPLOYMENT_PERSONA_PREFIX"),
    text: PERSONA_PREFIX,
  });
  // The derived plan policy: the durable `da.plan-mode` document is the state, the
  // provider's projection is the sync value this section reads, and the request has to be
  // committed before the prompt renders. An off session contributes no section, so the
  // cached prefix and a later request differ only while the mode is on.
  prompt.section({
    name: "plan-policy",
    order: prompt.getSectionOrder("PLAN_POLICY"),
    text: (input) => (planPolicy.get(input.sessionId) ? PLAN_MODE_INSTRUCTION : ""),
    interpolate: false,
  });
  prompt.section({
    name: "app-web-surface",
    order: prompt.getSectionOrder("WEB_SURFACE"),
    // No configured URL means no GUI fact to name, so the orientation section renders away
    // instead of claiming a runtime context that is not there.
    text: () => (webUrl === undefined || webUrl.trim() === "" ? "" : APP_WEB_SURFACE),
    interpolate: false,
  });
}
