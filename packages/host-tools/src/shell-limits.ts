import type { ShellSettings } from "@durable-agents/contracts";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import type { JsonValue } from "./types.js";

/**
 * The host's configured shell limits, applied to the shell tools.
 *
 * Pi's shell tools take an optional `timeout` argument and keep a default output
 * window; this host's Settings page owns both values. The wrap runs at agent
 * resolution (the same place every other policy in this directory is applied), so
 * `outputLimits` and the one-sentence description are computed from the getter at
 * that point, while `execute` reads it again: a settings change lands on the next
 * call. A model timeout and the configured default are both clamped at
 * `maxTimeoutSeconds`; `timeoutSeconds: null` means this host sets no default.
 *
 * The generic result boundary still applies to the shell result (24 KB inline, with
 * the full text spilled): `outputLimits.maxBytes` bounds the tool's own retention
 * window, not the model-facing result.
 */

/** The tools the shell policy owns. Every other tool is returned unchanged. */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "powershell"]);

/** Bytes as the model reads them: whole KiB when exact, else the raw byte count. */
function formatBytes(bytes: number): string {
  if (bytes % 1024 === 0) return `${bytes / 1024} KB`;
  return `${bytes} bytes`;
}

/**
 * The one sentence the description carries: the effective default, the cap, the output cap and
 * Upstream's promotion semantics. The timeout is not a kill deadline here: job tracking promotes a
 * command that outlives it to a background job (J3), and the description must say so.
 */
function defaultsSentence(settings: ShellSettings): string {
  const timeoutCap = `clamps a requested timeout at ${settings.maxTimeoutSeconds} seconds`;
  const outputCap = `caps output at ${formatBytes(settings.maxOutputBytes)}`;
  const promotion =
    "on expiry the command moves to the background as a job instead of being killed";
  return settings.timeoutSeconds === null
    ? `This host sets no default timeout, ${timeoutCap}, and ${outputCap}; ${promotion}.`
    : `This host runs a command with no explicit timeout for ${Math.min(settings.timeoutSeconds, settings.maxTimeoutSeconds)} seconds by default, ${timeoutCap}, and ${outputCap}; ${promotion}.`;
}

/**
 * Wrap one shell tool with the host's live `ShellSettings`.
 *
 * `limits` is a getter, not a snapshot: the host resolves `hostSettings()` on every
 * read, so the description and output window at resolution and the injected timeout
 * at call time are the values configured then. A non-shell tool is returned as the
 * same registration, so a wrap list can name both shell tools without a branch at
 * each call site.
 */
export function withShellLimits<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
  limits: () => ShellSettings,
): ToolRegistration<TParameters, TDetails> {
  if (!SHELL_TOOL_NAMES.has(tool.name)) return tool;
  const resolved = limits();
  return {
    ...tool,
    // One sentence, appended to Pi's own description: the numbers Pi shipped
    // (2000 lines / 50 KB) are its defaults, not necessarily this host's.
    description: `${tool.description} ${defaultsSentence(resolved)}`,
    outputLimits: { retain: "tail", maxBytes: resolved.maxOutputBytes },
    async execute(args, api, context) {
      const live = limits();
      const provided = args as Record<string, unknown>;
      const requested = provided["timeout"];
      // The shell schema owns `timeout`; the harness validated the model's arguments
      // against it before this wrapper ran, so a model timeout is always a number.
      const chosen = typeof requested === "number" ? requested : live.timeoutSeconds;
      // A null default and no model timeout leave nothing to inject.
      if (chosen === null) return tool.execute(args, api, context);
      const effective = Math.min(chosen, live.maxTimeoutSeconds);
      // Only a value the wrapper changes is injected: an unchanged request reaches the
      // tool byte for byte.
      if (effective === requested) return tool.execute(args, api, context);
      const injected = { ...provided, timeout: effective };
      return tool.execute(injected as never, api, context);
    },
  };
}
