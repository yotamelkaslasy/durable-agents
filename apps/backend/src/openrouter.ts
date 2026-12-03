import { createModels, type MutableModels } from "@earendil-works/pi-ai";
import { openrouterProvider } from "@earendil-works/pi-ai/providers/openrouter";

/** The only environment name this host reads for a provider key. */
export const OPENROUTER_API_KEY_NAME = "OPENROUTER_API_KEY";

/** Chat model used when `DURABLE_AGENTS_MODEL` is unset. Present in the pinned catalog. */
export const DEFAULT_OPENROUTER_MODEL_ID = "anthropic/claude-sonnet-4.6";

export const OPENROUTER_PROVIDER_ID = "openrouter";

export interface OpenRouterModels {
  readonly models: MutableModels;
  readonly providerId: string;
  readonly modelId: string;
}

/**
 * A pi-ai collection whose only real provider is OpenRouter.
 * The key is passed in. This function does not read the environment.
 */
export function createOpenRouterModels(options: {
  readonly apiKey: string;
  readonly modelId?: string;
}): OpenRouterModels {
  const apiKey = options.apiKey.trim();
  if (apiKey.length === 0) throw new Error(`${OPENROUTER_API_KEY_NAME} is not set`);
  const modelId = options.modelId ?? DEFAULT_OPENROUTER_MODEL_ID;
  const models = createModels({
    authContext: {
      env: (name) => Promise.resolve(name === OPENROUTER_API_KEY_NAME ? apiKey : undefined),
      fileExists: () => Promise.resolve(false),
    },
  });
  models.setProvider(openrouterProvider());
  if (models.getModel(OPENROUTER_PROVIDER_ID, modelId) === undefined) {
    throw new Error(`unknown OpenRouter chat model: ${modelId}`);
  }
  return { models, providerId: OPENROUTER_PROVIDER_ID, modelId };
}
