import type { SandboxMode } from "@durable-agents/contracts";
import type { PromptRegistry } from "@durable-agents/host-system-prompt";

/**
 * The model-facing sandbox policy, contributed as a runtime context (never a
 * system-prompt section) because it names live session facts: the deployment's current
 * mode and, for `workspace-write`, the session root.
 *
 * Ported from upstream at the pin (`packages/sandbox/sandbox-policy/src/index.ts`
 * `renderPolicyContext`) and adapted to this host's names plus the one local caveat the
 * port adds: the file tools stay confined to the session workspace in every mode
 * (deviation 5 — `danger-full-access` widens the shell only). Like upstream's version, the
 * text describes the policy without inventorying capabilities: the model probes by
 * trying a tool and following that tool's denial guidance.
 */

/** The runtime-context attribution name of the sandbox policy fact. */
export const SANDBOX_POLICY_CONTEXT_NAME = "sandbox:policy";

/**
 * The local names and the file-tools caveat. Upstream says "upstream file policy"; this host says
 * "durable-agents file policy", and every mode ends with the standing path boundary
 * because this host never widens the file tools.
 */
const FILE_TOOLS_CAVEAT =
  " File tools (read, write, edit) stay confined to the session workspace in every sandbox mode.";

/**
 * Render the policy for one mode. The root is only stated when the caller has one: a
 * context assembly without a session cwd still names the mode it enforces.
 */
export function sandboxPolicyText(mode: SandboxMode, workspaceRoot: string | undefined): string {
  switch (mode) {
    case "read-only":
      return (
        "Current durable-agents file policy: read-only. Any available operation enforced by the " +
        "file sandbox cannot modify files in the standing mode. Do not refuse a required modification " +
        "from this policy alone: try an available tool normally and follow any denial and escalation " +
        `guidance it returns.${FILE_TOOLS_CAVEAT}`
      );
    case "workspace-write": {
      const root =
        workspaceRoot === undefined || workspaceRoot.length === 0
          ? "the session workspace"
          : `the session workspace: ${JSON.stringify(workspaceRoot)}`;
      return (
        `Current durable-agents file policy: workspace-write. Any available operation enforced by the ` +
        `file sandbox may modify files under ${root}. Some platform temporary areas may also be ` +
        `writable.${FILE_TOOLS_CAVEAT}`
      );
    }
    case "danger-full-access":
      return (
        "Current durable-agents file policy: danger-full-access. The file sandbox does not restrict " +
        `file modifications by available operations.${FILE_TOOLS_CAVEAT}`
      );
    default: {
      // SandboxMode is a closed same-process union; this branch is only the static guard.
      const unreachable: never = mode;
      throw new Error(`unreachable sandbox mode: ${String(unreachable)}`);
    }
  }
}

/**
 * Register the sandbox policy runtime context on the host prompt registry. The text
 * provider reads the live default-mode getter on every assembly, so a Settings save
 * changes the snapshot without re-registering it, and `interpolate: false` keeps a
 * workspace path containing brace syntax literal (like the working-directory line).
 *
 * Call this before the Pi carrier is created: its section list is fixed at creation,
 * and a later context registration would not reach the model. Returns the registry's
 * disposer; the host keeps the registration for its lifetime.
 */
export function registerSandboxPolicyContext(
  prompt: PromptRegistry,
  defaultMode: () => SandboxMode,
): () => void {
  return prompt.context({
    name: SANDBOX_POLICY_CONTEXT_NAME,
    order: prompt.getContextOrder("SANDBOX_POLICY"),
    interpolate: false,
    text: (input) => sandboxPolicyText(defaultMode(), input.cwd),
  });
}
