import type { Models } from "@earendil-works/pi-ai";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";
import type { SessionModelCatalog } from "@durable-agents/host-session";

/**
 * The host's one session model catalog: the raw provider collection narrowed to the two
 * reads the host makes - a session write's model facts, and the selected model's context
 * window for the instruction budget. `openHost` builds it once and passes the same
 * instance to the session lifecycle and the runtime-context owner; a second construction
 * would be a second reader of the same catalog.
 */
export function createSessionModelCatalog(models: Models): SessionModelCatalog {
  return {
    model: (provider, modelId) => {
      const known = models.getModel(provider, modelId);
      return known === undefined
        ? undefined
        : {
            name: known.name,
            contextWindow: known.contextWindow,
            supportedThinkingLevels: getSupportedThinkingLevels(known),
          };
    },
  };
}
