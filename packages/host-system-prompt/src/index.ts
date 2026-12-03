/**
 * Host-owned prompt contributions, assembly, strict rendering and the Pi carrier.
 *
 * Port of the upstream system-prompt contract adapted to this host: one agent per session (no scope layers), Pi renders the sections, and the host owns the
 * ordering, interpolation and failure semantics. The registry keeps the portable contract — ordered sections,
 * named order slots, dynamic contexts with required/suppression, strict variables, complete prompt, assembly
 * refresh — and drops upstream composition that has no local consumer (Cordis scopes, assembly waterfall,
 * tool-schema ownership). The Pi adapter keeps one untagged section per registered contribution so the model
 * text equals {@link renderPrompt}; the guard adapter is the request-attempt fallback for required context.
 *
 * Deviation from upstream (carrier, not contract): Pi renders from `pi.system` sections, so a throwing render keeps
 * the previously shown text instead of failing the request (Pi policy); a disposal after the extension is
 * created removes the contribution from the assembly but not from the fixed Pi section list.
 */
import {
  defineExtension,
  GenerationTask,
  hook,
  type Extension,
  type PromptInput,
} from "@earendil-works/pi-durable";

/**
 * The centrally allocated prompt-section positions this host has a consumer for. The names and numeric
 * bands mirror upstream's `SECTION_ORDERS`;
 * Pi-key-safe kebab section names differ from upstream's colon names by design. Contributor order is
 * `(order, code-unit name)`; adjacent slots are at least ten apart.
 */
export type PromptSectionOrderName =
  | "HARNESS_IDENTITY"
  | "DEPLOYMENT_PERSONA_PREFIX"
  | "PLAN_POLICY"
  | "CODEMODE"
  | "FILE_REFERENCE"
  | "TOOL_BASH"
  | "TOOL_READ"
  | "TOOL_WRITE"
  | "TOOL_EDIT"
  | "TOOL_GLOB"
  | "TOOL_GREP"
  | "TOOL_JOBS"
  | "TOOL_SUBAGENT"
  | "TOOL_GOAL"
  | "TOOL_SCHEDULE"
  | "TOOL_PTY"
  | "TOOL_LSP"
  | "TOOL_WEB_FETCH"
  | "DELIVERABLE_FILE_REFERENCES"
  | "WEB_SURFACE";
/** The centrally allocated runtime-context positions this host has a consumer for. */
export type PromptContextOrderName =
  | "AGENT_IDENTITY"
  | "WORKING_DIRECTORY"
  | "SANDBOX_POLICY"
  | "PERMISSION_PRESET"
  | "SUBAGENT_DELEGATION"
  | "IMPLEMENTATION_CHECKOUT"
  | "WEB_SURFACE";

/** A request agent's selected model; the persona template interpolates its id. */
export interface AssembleModelRef {
  readonly provider: string;
  readonly modelId: string;
}

/**
 * One assembly request: the session identity, its fixed working directory, the tool names the request
 * offers and the request agent's model. The same object is passed to every registered text provider.
 */
export interface AssembleInput {
  readonly sessionId: string;
  readonly cwd?: string;
  readonly toolNames?: readonly string[];
  /** The resolved request model; absent only outside the generation path (the runtime-context assembly). */
  readonly model?: AssembleModelRef;
  readonly signal?: AbortSignal;
}

/** One contributed system-prompt section (registry input). */
export interface PromptSectionContribution {
  /** Unique, Pi-key-safe name (`/^[a-z][a-z0-9_-]*$/`; `instructions` is reserved by pi-durable). */
  readonly name: string;
  /** Sections render in ascending order; equal orders use code-unit name order. */
  readonly order: number;
  /**
   * Static text or a provider evaluated once per assembly. With `interpolate` unset the text may reference
   * `{{variable}}` names; the reference is resolved by {@link renderPrompt}, not here.
   */
  readonly text: string | ((input: AssembleInput) => string);
  /** Whether to interpolate prompt variables. Defaults to true; false preserves literal text. */
  readonly interpolate?: boolean;
  /**
   * Treat this contribution as the complete prompt: assembly still resolves every contribution, then this
   * section becomes the sole section. More than one effective complete section makes assembly fail.
   */
  readonly complete?: boolean;
}

/** One contributed dynamic runtime-context section (registry input). */
export interface PromptContextContribution {
  /** Unique name; also the attribution unit of the model-facing snapshot. */
  readonly name: string;
  /** Contexts are joined in ascending order only; equal orders keep registration order. */
  readonly order: number;
  /** Static text or a provider evaluated at assembly and again at admission refresh. Empty text contributes nothing. */
  readonly text: string | ((input: AssembleInput) => string);
  /** Whether to interpolate prompt variables. Defaults to true; false preserves literal text. */
  readonly interpolate?: boolean;
  /** Keep this operational context when optional runtime context is suppressed. */
  readonly required?: boolean;
}

/** One section of an assembly: its text is resolved but not yet interpolated. */
export interface AssembledSection {
  readonly name: string;
  readonly text: string;
  readonly interpolate?: boolean;
}

/** One context of an assembly: its text is resolved but not yet interpolated. */
export interface AssembledContext {
  readonly name: string;
  readonly text: string;
  readonly interpolate?: boolean;
}

/** The prompt inputs assembled for one request or one durable-context refresh. */
export interface PromptAssembly {
  readonly sections: readonly AssembledSection[];
  readonly contexts: readonly AssembledContext[];
  readonly variables: Readonly<Record<string, string | undefined>>;
}

/**
 * The host's prompt-contribution registry. One instance belongs to the composition root; it owns the named
 * order slots, registrations and their disposers, and the two pure render steps' inputs.
 */
export interface PromptRegistry {
  /** Register an ordered prompt section. A duplicate name or a non-finite order throws. */
  section(contribution: PromptSectionContribution): () => void;
  /** Register an ordered dynamic context. A duplicate name or a non-finite order throws. */
  context(contribution: PromptContextContribution): () => void;
  /** Register a `{{variable}}` provider. An invalid or duplicate name throws. */
  variable(name: string, provider: (input: AssembleInput) => string | undefined): () => void;
  /** Suppress every optional context; `required` contexts remain. Composable and disposable. */
  suppressContexts(): () => void;
  /** The centrally owned numeric placement of a repository prompt section. */
  getSectionOrder(name: PromptSectionOrderName): number;
  /** The centrally owned numeric placement of a repository runtime context. */
  getContextOrder(name: PromptContextOrderName): number;
  /** Resolve variables, sections and contexts into one assembly. Loud on invalid registrations. */
  assemble(input: AssembleInput): Promise<PromptAssembly>;
  /**
   * Re-evaluate the registered context providers for request admission: current suppression applies, missing
   * required contexts are restored in registry order, and sections and variables stay the accepted assembly's.
   */
  refreshContext(accepted: PromptAssembly, input: AssembleInput): PromptAssembly;
}

/**
 * The host's required-context read for the request fallback. `sessionId` is the durable conversation identity
 * string the request belongs to (`String(api.conversationId)`), so an implementation that keys by the host's
 * public session UUID maps it through its identity boundary first.
 */
export interface RequiredContextPort {
  /** The exact required user-message texts that must appear in the request. */
  requiredUserMessages(sessionId: string): Promise<readonly string[]>;
}

/**
 * The centrally owned order slots, addressable only by name so contributors never import a numeric literal.
 * Section and context sequences are independent. Values are unique integers at least ten apart.
 */
const SECTION_ORDERS: Readonly<Record<PromptSectionOrderName, number>> = {
  HARNESS_IDENTITY: -1000,
  DEPLOYMENT_PERSONA_PREFIX: 0,
  // Upstream's slot for the plan-mode guidance (packages/core/system-prompt/src/index.ts
  // at the pin: PLAN_POLICY 500): after the deployment persona, before the mode/code
  // sections. This host renders the same policy text from the plan-mode document.
  PLAN_POLICY: 500,
  CODEMODE: 800,
  FILE_REFERENCE: 900,
  TOOL_BASH: 1000,
  TOOL_READ: 1100,
  TOOL_WRITE: 1200,
  TOOL_EDIT: 1300,
  TOOL_GLOB: 1400,
  TOOL_GREP: 1500,
  TOOL_JOBS: 1600,
  // The subagent control guidance takes a slot of its own between the jobs and goal sections: its
  // central text is the completion wait and correction loop, not a per-tool description (the six
  // subagent tools share one section). The slot stays ten apart from both neighbours.
  TOOL_SUBAGENT: 1625,
  TOOL_GOAL: 1650,
  // The scheduler sits between the goal and terminal guidance: a scheduled prompt is a message
  // the session receives later, distinct from a goal's continuation rounds.
  TOOL_SCHEDULE: 1662,
  // Upstream places the terminal guidance before its LSP section (packages/core/system-prompt/src/index.ts
  // at the pin: TOOL_PTY 1700, TOOL_LSP 2200); this host's compressed bands keep that pty-before-lsp
  // relation. Upstream puts its TOOL_GOAL last (2400), so placing this host's PTY slot after the local
  // TOOL_GOAL (1650) is a deliberate local ordering difference, not a upstream mirror.
  TOOL_PTY: 1675,
  TOOL_LSP: 1700,
  // Upstream places its web-fetch guidance after the LSP section at the pin
  // (packages/core/system-prompt/src/index.ts: TOOL_WEB_FETCH 2100); this host keeps
  // that relation in its compressed bands.
  TOOL_WEB_FETCH: 1800,
  DELIVERABLE_FILE_REFERENCES: 9000,
  WEB_SURFACE: 10100,
};

const CONTEXT_ORDERS: Readonly<Record<PromptContextOrderName, number>> = {
  // Who the session is precedes every fact about where it runs (upstream's harness identity
  // context sits first among the process facts).
  AGENT_IDENTITY: 95,
  WORKING_DIRECTORY: 100,
  // Upstream's placement (packages/core/system-prompt/src/index.ts at the pin): the sandbox
  // policy follows the working directory and precedes the process-specific endpoints.
  SANDBOX_POLICY: 110,
  // Upstream's approval-policy slot (packages/core/system-prompt/src/index.ts at the pin).
  // This host narrates its permission preset there, not upstream's ask/never policy.
  PERMISSION_PRESET: 115,
  // A delegated child's fixed permission scope, stated once per request (upstream's
  // SUBAGENT_DELEGATION context). It follows the permission preset it constrains.
  SUBAGENT_DELEGATION: 120,
  // The harness's own source root: a process fact like the page origin, and like it a
  // context rather than a prompt section so a checkout move never rewrites a logged prompt.
  IMPLEMENTATION_CHECKOUT: 200,
  WEB_SURFACE: 210,
};

/** The model-facing snapshot preamble; byte-exact with the pinned upstream renderer. */
const CONTEXT_SNAPSHOT_PREAMBLE =
  "Current runtime context. This snapshot supersedes earlier runtime-context snapshots.\n\n";

/** A Pi section/key identifier: the carrier's key grammar. */
const SECTION_NAME = /^[a-z][a-z0-9_-]*$/;

/** A prompt-variable reference name. */
const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/;

/** A complete `{{...}}` reference group at the scan position (the name is validated after the match). */
const GROUP_AT = /^\{\{([^{}]*)\}\}/;

/** pi-durable reserves this section key for the agent's own `instructions` text. */
const RESERVED_SECTION_NAME = "instructions";

/** The private bridge from a registry instance to the Pi adapter; not part of the public contract. */
const REGISTRY_INTERNAL: unique symbol = Symbol("durable-agents.host-system-prompt.registry");

interface RegistryInternals {
  /** Every registered section, in model-visible order (order, then code-unit name). */
  orderedSectionNames(): readonly string[];
  assemble(input: AssembleInput): Promise<PromptAssembly>;
}

type RegistryWithInternals = PromptRegistry & { readonly [REGISTRY_INTERNAL]: RegistryInternals };

/** Code-unit name comparison — locale-independent, so the order is identical on every machine. */
function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Order sections by their explicit placement, then deterministically by name. */
function compareSections(a: PromptSectionContribution, b: PromptSectionContribution): number {
  return a.order - b.order || compareNames(a.name, b.name);
}

/** Resolve one registered context's text without interpolating it. */
function resolveContext(entry: PromptContextContribution, input: AssembleInput): AssembledContext {
  return {
    name: entry.name,
    text: typeof entry.text === "function" ? entry.text(input) : entry.text,
    ...(entry.interpolate === undefined ? {} : { interpolate: entry.interpolate }),
  };
}

/** Resolve one registered section's text without interpolating it. */
function resolveSection(entry: PromptSectionContribution, input: AssembleInput): AssembledSection {
  return {
    name: entry.name,
    text: typeof entry.text === "function" ? entry.text(input) : entry.text,
    ...(entry.interpolate === undefined ? {} : { interpolate: entry.interpolate }),
  };
}

/**
 * Interpolate one section or context, attributing diagnostics to its owning contribution. Complete simple
 * groups only: a lone `{{` is literal prose, an unregistered or prototype name throws, a registered but
 * undefined value throws, and substituted values are never rescanned.
 */
function interpolate(
  text: string,
  variables: Readonly<Record<string, string | undefined>>,
  kind: "section" | "context",
  name: string,
): string {
  let result = "";
  let last = 0;
  for (let open = text.indexOf("{{"); open >= 0; open = text.indexOf("{{", last)) {
    const group = GROUP_AT.exec(text.slice(open));
    if (group === null) {
      // A later closing brace makes this malformed; otherwise it is literal prose.
      if (text.indexOf("}}", open + 2) >= 0) {
        throw new Error(
          `malformed prompt variable reference at "${text.slice(open, open + 16)}…" in ${kind} "${name}" (references are complete simple {{name}} groups)`,
        );
      }
      result += text.slice(last, open + 2);
      last = open + 2;
      continue;
    }
    // `{{}}` yields an empty name and follows the malformed-reference path.
    const variable = group[0].slice(2, -2);
    if (!VARIABLE_NAME.test(variable)) {
      throw new Error(
        `malformed prompt variable reference "{{${variable}}}" in ${kind} "${name}" (variable names match ${String(VARIABLE_NAME)})`,
      );
    }
    // Do not resolve unregistered names through Object.prototype.
    if (!Object.hasOwn(variables, variable)) {
      const known = Object.keys(variables);
      throw new Error(
        `unknown prompt variable "{{${variable}}}" in ${kind} "${name}"; registered variables: ${known.length > 0 ? known.join(", ") : "(none)"}`,
      );
    }
    const value = variables[variable];
    if (value === undefined) {
      throw new Error(
        `prompt variable "{{${variable}}}" has no value for this assembly (${kind} "${name}")`,
      );
    }
    result += text.slice(last, open) + value;
    last = open + group[0].length;
  }
  return result + text.slice(last);
}

/** Render one assembled section's model-visible text. */
function renderSectionText(
  section: AssembledSection,
  variables: Readonly<Record<string, string | undefined>>,
): string {
  return section.interpolate === false
    ? section.text
    : interpolate(section.text, variables, "section", section.name);
}

/** Render one assembled context's model-visible text. */
function renderContextText(
  context: AssembledContext,
  variables: Readonly<Record<string, string | undefined>>,
): string {
  return context.interpolate === false
    ? context.text
    : interpolate(context.text, variables, "context", context.name);
}

/**
 * Create the one host-owned prompt registry.
 *
 * Registration order is preserved for equal context orders (the model-facing snapshot has no name tie-break);
 * sections sort by (order, code-unit name), so registration order never determines model-visible section order.
 */
export function createPromptRegistry(): PromptRegistry {
  const sections = new Map<string, PromptSectionContribution>();
  const contexts = new Map<string, PromptContextContribution>();
  const variables = new Map<string, (input: AssembleInput) => string | undefined>();
  const suppressors = new Set<symbol>();

  const assemble = async (input: AssembleInput): Promise<PromptAssembly> => {
    const resolvedVariables: Record<string, string | undefined> = {};
    for (const [name, provider] of variables) resolvedVariables[name] = provider(input);

    const sectionDefinitions = [...sections.values()].sort(compareSections);
    const completeSections = sectionDefinitions.filter((section) => section.complete === true);
    if (completeSections.length > 1) {
      throw new Error(
        `multiple complete prompt sections are active: ${completeSections
          .map((section) => JSON.stringify(section.name))
          .join(", ")}`,
      );
    }
    let completeSection: AssembledSection | undefined;
    const assembledSections = sectionDefinitions.map((section) => {
      const assembled = resolveSection(section, input);
      if (section.complete === true) completeSection = { ...assembled };
      return assembled;
    });

    const runtimeContextSuppressed = suppressors.size > 0;
    const assembledContexts = [...contexts.values()]
      .filter((entry) => !runtimeContextSuppressed || entry.required === true)
      .sort((a, b) => a.order - b.order)
      .map((entry) => resolveContext(entry, input));

    return {
      // A complete section is the whole prompt, whatever the other contributions assembled.
      sections: completeSection === undefined ? assembledSections : [completeSection],
      contexts: assembledContexts,
      variables: resolvedVariables,
    };
  };

  const refreshContext = (accepted: PromptAssembly, input: AssembleInput): PromptAssembly => {
    const registered = new Map(contexts);
    const suppressed = suppressors.size > 0;
    const required = new Map([...registered].filter(([, entry]) => entry.required === true));
    const refreshed: AssembledContext[] = [];
    for (const context of accepted.contexts) {
      const provider = registered.get(context.name);
      required.delete(context.name);
      if (suppressed && provider?.required !== true) continue;
      refreshed.push(provider === undefined ? context : resolveContext(provider, input));
    }
    // Restore the required contexts a previous acceptance lost, in registry order.
    for (const provider of required.values()) {
      const index = refreshed.findIndex((entry) => {
        const next = registered.get(entry.name);
        return next !== undefined && next.order > provider.order;
      });
      refreshed.splice(index < 0 ? refreshed.length : index, 0, resolveContext(provider, input));
    }
    return { ...accepted, contexts: refreshed };
  };

  const internals: RegistryInternals = {
    orderedSectionNames: () =>
      [...sections.values()].sort(compareSections).map((section) => section.name),
    assemble,
  };

  const registry: RegistryWithInternals = {
    section(contribution) {
      if (typeof contribution.name !== "string" || !SECTION_NAME.test(contribution.name)) {
        throw new Error(
          `invalid prompt section name "${String(contribution.name)}" (Pi section keys match ${String(SECTION_NAME)})`,
        );
      }
      if (contribution.name === RESERVED_SECTION_NAME) {
        throw new Error(
          `prompt section name "${RESERVED_SECTION_NAME}" is reserved by pi-durable for the agent instructions`,
        );
      }
      if (!Number.isFinite(contribution.order)) {
        throw new TypeError(`prompt section "${contribution.name}" order must be a finite number`);
      }
      if (sections.has(contribution.name)) {
        throw new Error(`prompt section "${contribution.name}" is already registered`);
      }
      sections.set(contribution.name, contribution);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (sections.get(contribution.name) === contribution) sections.delete(contribution.name);
      };
    },
    context(contribution) {
      if (!Number.isFinite(contribution.order)) {
        throw new TypeError(`prompt context "${contribution.name}" order must be a finite number`);
      }
      if (contexts.has(contribution.name)) {
        throw new Error(`prompt context "${contribution.name}" is already registered`);
      }
      contexts.set(contribution.name, contribution);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (contexts.get(contribution.name) === contribution) contexts.delete(contribution.name);
      };
    },
    variable(name, provider) {
      if (!VARIABLE_NAME.test(name)) {
        throw new Error(
          `invalid prompt variable name "${name}" (must match ${String(VARIABLE_NAME)})`,
        );
      }
      if (variables.has(name)) {
        throw new Error(`prompt variable "${name}" is already registered`);
      }
      variables.set(name, provider);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (variables.get(name) === provider) variables.delete(name);
      };
    },
    suppressContexts() {
      const token = Symbol("context-suppressor");
      suppressors.add(token);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        suppressors.delete(token);
      };
    },
    getSectionOrder(name) {
      if (!Object.hasOwn(SECTION_ORDERS, name)) {
        throw new TypeError(`unknown prompt section order name "${String(name)}"`);
      }
      return SECTION_ORDERS[name];
    },
    getContextOrder(name) {
      if (!Object.hasOwn(CONTEXT_ORDERS, name)) {
        throw new TypeError(`unknown prompt context order name "${String(name)}"`);
      }
      return CONTEXT_ORDERS[name];
    },
    assemble,
    refreshContext,
    [REGISTRY_INTERNAL]: internals,
  };
  return registry;
}

/**
 * Interpolate strict `{{variable}}` references, drop empty sections, and join the rest with blank lines.
 * Sections with `interpolate: false` retain literal text. Malformed, unknown, or undefined references throw;
 * a lone `{{` without any later `}}` is literal prose, and substituted values are not scanned again.
 */
export function renderPrompt(assembly: PromptAssembly): string {
  return assembly.sections
    .map((section) => renderSectionText(section, assembly.variables))
    .filter((text) => text.length > 0)
    .join("\n\n");
}

/**
 * Render the current runtime-context snapshot, preserving the named contributions it was assembled from.
 * Contributions with `interpolate: false` keep literal text; contributions that render empty are dropped.
 */
export function renderContextSections(
  assembly: PromptAssembly,
): readonly { readonly name: string; readonly text: string }[] {
  return assembly.contexts
    .map((context) => ({
      name: context.name,
      text: renderContextText(context, assembly.variables),
    }))
    .filter((section) => section.text.length > 0);
}

/**
 * Join an already-rendered context section list into the model-facing snapshot: one blank-line-separated body
 * under the exact supersession preamble, or `''` when no context is active.
 */
export function joinContextSections(
  sections: readonly { readonly name: string; readonly text: string }[],
): string {
  const body = sections.map((section) => section.text).join("\n\n");
  if (body.length === 0) return "";
  return `${CONTEXT_SNAPSHOT_PREAMBLE}${body}`;
}

/** Render the complete dynamic context snapshot (`renderContextSections` + `joinContextSections`). */
export function renderContextSnapshot(assembly: PromptAssembly): string {
  return joinContextSections(renderContextSections(assembly));
}

/** The private bridge a Pi extension needs; a foreign registry implementation is a composition bug. */
function internalsOf(registry: PromptRegistry): RegistryInternals {
  const internals = (registry as Partial<RegistryWithInternals>)[REGISTRY_INTERNAL];
  if (internals === undefined) {
    throw new TypeError(
      "createPromptExtension() requires a registry created by createPromptRegistry()",
    );
  }
  return internals;
}

/** Map one Pi render input to the host's assembly input. */
function assembleInputOf(input: PromptInput): AssembleInput {
  const cwd = input.agent.cwd;
  const model = input.agent.model;
  return {
    sessionId: String(input.conversationId),
    ...(typeof cwd === "string" ? { cwd } : {}),
    toolNames: input.agent.tools.map((tool) => tool.name),
    ...(model === undefined ? {} : { model: { provider: model.provider, modelId: model.modelId } }),
  };
}

/**
 * Expose the registry as the Pi prompt carrier: one untagged Pi section per registered contribution, in
 * model-visible order. Pi passes the same `PromptInput` object to every section of one request, so the
 * assembly is computed once per request and shared; a section whose contribution was disposed renders away.
 *
 * Call this after the composition root has registered every section: the Pi section list is fixed at creation
 * time, so a later registration would not reach the prompt.
 */
export function createPromptExtension(registry: PromptRegistry): Extension {
  const internals = internalsOf(registry);
  const assemblies = new WeakMap<object, Promise<PromptAssembly>>();
  const assemblyFor = (input: PromptInput): Promise<PromptAssembly> => {
    const cached = assemblies.get(input);
    if (cached !== undefined) return cached;
    const promised = internals.assemble(assembleInputOf(input));
    assemblies.set(input, promised);
    return promised;
  };
  return defineExtension({
    name: "prompt-contributions",
    sections: internals.orderedSectionNames().map((name) => ({
      key: name,
      tag: false,
      render: async (input: PromptInput): Promise<string | undefined> => {
        const assembly = await assemblyFor(input);
        const section = assembly.sections.find((candidate) => candidate.name === name);
        if (section === undefined) return undefined;
        const text = renderSectionText(section, assembly.variables);
        return text.length === 0 ? undefined : text;
      },
    })),
  });
}

/** The exact text of one user-role model message, or undefined when it carries anything else. */
function userMessageText(message: {
  readonly role: string;
  readonly content: unknown;
}): string | undefined {
  if (message.role !== "user") return undefined;
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return undefined;
  const texts: string[] = [];
  for (const part of content) {
    if (typeof part !== "object" || part === null) return undefined;
    const record = part as { readonly type?: unknown; readonly text?: unknown };
    if (record.type !== "text" || typeof record.text !== "string") return undefined;
    texts.push(record.text);
  }
  return texts.join("");
}

/**
 * Inject the host's required user-role context into a request attempt when the request messages lack its exact
 * text. The injection is transient (the hook's result is used for that attempt only) and is the fallback for a
 * mid-run compaction that removed a durable required context; the durable path still re-admits it on the next
 * submit. Port failures propagate so a missing required fact cannot be silently ignored.
 */
export function createRequiredContextGuardExtension(port: RequiredContextPort): Extension {
  return defineExtension({
    name: "required-context-guard",
    hooks: [
      hook(GenerationTask, {
        async beforeRequest(request, api) {
          // Empty text cannot be the required fact; treat it as absent rather than injecting a blank message.
          const required = (await port.requiredUserMessages(String(api.conversationId))).filter(
            (message) => message.length > 0,
          );
          if (required.length === 0) return undefined;
          const present = new Set<string>();
          for (const message of request.messages) {
            const text = userMessageText(message);
            if (text !== undefined) present.add(text);
          }
          const timestamp = Date.now();
          const missing = required
            .filter((text) => !present.has(text))
            .map((text) => ({
              role: "user" as const,
              content: [{ type: "text" as const, text }],
              timestamp,
            }));
          if (missing.length === 0) return undefined;
          return { messages: [...request.messages, ...missing] };
        },
      }),
    ],
  });
}
