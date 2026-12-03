import type { ToolRegistration } from "@earendil-works/pi-durable";
import { sandboxDenialMarker } from "@durable-agents/host-sandbox";
import type { SandboxMode } from "@durable-agents/contracts";
import { PERMISSION_REFUSAL_CODE } from "./permission.js";
import { textOutput } from "./text-output.js";
import type { JsonValue } from "./types.js";

/**
 * The file half of the sandbox seam (B5c): `write` and `edit` are refused under
 * `read-only` before their implementation runs, and delegated unchanged otherwise.
 *
 * The wrapper is deliberately the outer layer over `withFileObservation` (the sandbox
 * extension is installed after the file-observation extension), so a refused mutation
 * touches neither the observed-file bookkeeping nor the tool. The workspace jail
 * remains the standing path boundary in every mode — a deliberate local posture:
 * `danger-full-access` widens the shell only, never the file tools.
 *
 * Upstream has no separate file fence here: its `tool-fs` exposes the same
 * `sandbox_permissions` escalation fields as its shell family, but this host's file
 * tools are already path-confined and a widen has nothing to widen; the read-only
 * denial is the only file-effect policy this host applies, so there is no file-tool
 * escalation argument.
 */

/** The file tools the fence owns. Every other tool is returned unchanged. */
const FILE_TOOL_NAMES: ReadonlySet<string> = new Set(["write", "edit"]);

/** The path argument the refusal names, when it has one. */
function requestedPath(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const path = (args as { readonly path?: unknown }).path;
  return typeof path === "string" ? path : undefined;
}

/**
 * Wrap one file tool with the read-only fence. The live default mode is read on every
 * call, so a Settings save lands without rebuilding the surface; `workspace-write`
 * and `danger-full-access` delegate, and the path jail still refuses an outside path.
 */
export function withFileSandboxFence(
  tool: ToolRegistration,
  defaultMode: () => SandboxMode,
): ToolRegistration {
  if (!FILE_TOOL_NAMES.has(tool.name)) return tool;
  return {
    ...tool,
    async execute(args, api, context) {
      const mode = defaultMode();
      if (mode !== "read-only") return tool.execute(args, api, context);
      const path = requestedPath(args);
      const error =
        path === undefined
          ? `Cannot ${tool.name}: the file sandbox mode is read-only`
          : `Cannot ${tool.name} ${path}: the file sandbox mode is read-only`;
      const details: JsonValue = {
        code: PERMISSION_REFUSAL_CODE,
        error,
        sandbox: { mode, denied: true },
      };
      return {
        output: textOutput(`${error}\n${sandboxDenialMarker(mode)}`),
        isError: true,
        details,
      };
    },
  };
}
