import {
  defineExtension,
  defineTool,
  GenerationTask,
  hook,
  type Extension,
  type ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { textOutput } from "./text-output.js";

/**
 * `reload_host`: apply this host's own edited source to the running process.
 *
 * The tool is installed only when the app passes {@link HostReloadPort} — the
 * `selfdev` supervisor's mode. It runs the host's validation gate (the backend
 * typecheck), and only a passing gate arms the round's restart. The restart itself is
 * the `afterTools` hook's business: that hook runs after the round's tool results are
 * committed and before the next model request, so the model reads a committed result
 * saying the host is reloading, the app closes the host normally, and the supervisor
 * respawns it. A run cut off by that close resumes on the new process and sends its
 * request again — the loop this tool exists for.
 *
 * A failed gate changes nothing: no restart is armed, and the diagnostics are the
 * result. A child conversation is never offered the tool (`childExcludedTools`).
 */

export const RELOAD_HOST_TOOL_NAME = "reload_host";

/** What the app's validation gate reports. A failure carries the model-facing diagnostics. */
export type HostReloadValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly diagnostics: string };

/**
 * The app seam behind the tool. `validate` owns the gate (the app runs the backend
 * typecheck); `apply` is called once, from the round's `afterTools` hook, when the
 * host should restart. The package owns neither the compiler nor the process.
 */
export interface HostReloadPort {
  validate(): Promise<HostReloadValidation>;
  apply(): void;
}

/** The tool and the hook that arms the restart, both installed by `createHostTools`. */
export interface HostReload {
  readonly tool: ToolRegistration;
  readonly extension: Extension;
}

const RELOAD_DESCRIPTION =
  "Apply the edited source of the running host (durable-agents itself) to this process. " +
  "Only offered when the host runs under the selfdev supervisor. Runs the backend " +
  "typecheck; on success the host restarts after this tool round commits and the " +
  "conversation resumes on the new code. Call it after editing this repository's backend " +
  "or host packages, and last in the tool round: the gate runs again when the round " +
  "completes, so a round whose later calls change code again does not reload. A typecheck " +
  "failure returns the diagnostics and changes nothing.";

const VALIDATED_TEXT =
  "Typecheck passed. The host reloads after this tool round commits and this conversation resumes on the new code.";

/** A round-end gate failure the model cannot see: it is reported through the host's channel. */
class RoundEndGateError extends Error {
  constructor(diagnostics: string) {
    super(
      `[durable-agents] reload_host: the code changed after the call and the round-end typecheck failed; the host keeps running the current code.\n${diagnostics}`,
    );
    this.name = "RoundEndGateError";
  }
}

export function createHostReload(
  port: HostReloadPort,
  onReport?: (error: unknown) => void,
): HostReload {
  // Arming is per conversation and cleared by the next request it did not consume: the
  // hook fires for every generation in every conversation, a concurrent child's round
  // must not consume the parent's request, an aborted round must not restart the host
  // later, and two sessions may both ask. Process-local by design: the durable fact is
  // the committed tool result, and the restart is a process event.
  const armed = new Set<string>();
  const tool = defineTool({
    name: RELOAD_HOST_TOOL_NAME,
    description: RELOAD_DESCRIPTION,
    parameters: Type.Object({}),
    executionMode: "sequential",
    async execute(_args, api) {
      const validation = await port.validate();
      if (!validation.ok) {
        return {
          output: textOutput(
            `Typecheck failed; the host keeps running the current code.\n\n${validation.diagnostics}`,
          ),
          isError: true,
        };
      }
      armed.add(String(api.conversationId));
      return { output: textOutput(VALIDATED_TEXT) };
    },
  });
  const extension = defineExtension({
    name: "host-reload",
    tools: [tool],
    hooks: [
      hook(GenerationTask, {
        // A request after the round that armed nothing consumed means the round was cut
        // off: a reload requested there must not fire at an unrelated later moment.
        beforeRequest(_request, api) {
          armed.delete(String(api.conversationId));
        },
        // Every tool of the round is terminal here and its result entry is committed:
        // the safe point to stop the process. The gate runs once more because a later
        // call of the same round may have edited the source since the tool validated it.
        async afterTools(_assistant, _results, api) {
          if (!armed.delete(String(api.conversationId))) return;
          const validation = await port.validate();
          if (!validation.ok) {
            onReport?.(new RoundEndGateError(validation.diagnostics));
            return;
          }
          port.apply();
        },
      }),
    ],
  });
  return { tool, extension };
}
