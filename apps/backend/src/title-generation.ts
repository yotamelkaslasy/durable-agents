import type { Models } from "@earendil-works/pi-ai";
import {
  TitleError,
  type TitleGenerationRequest,
  type TitleGenerator,
} from "@durable-agents/host-session";

/**
 * The host's one real title generator: a bounded completion over the raw model
 * collection.
 *
 * It deliberately does not go through `instrumentModels`. That wrapper observes the
 * streams the harness asks for and matches each observation to a committed assistant
 * entry; an auxiliary title call commits no entry, so it would queue an observation
 * nothing ever drains. The raw collection is the honest seam: the request is recorded
 * durably by `host-session` before it reaches here.
 */
export function createTitleGenerator(models: Models): TitleGenerator {
  return {
    async generate(request: TitleGenerationRequest): Promise<string> {
      const model = models.getModel(request.provider, request.modelId);
      if (model === undefined) {
        throw new TitleError(`unknown title model: ${request.provider}/${request.modelId}`);
      }
      const startedAt = Date.now();
      const message = await models.completeSimple(
        model,
        {
          systemPrompt: request.systemPrompt,
          messages: request.messages.map((entry) => ({
            role: "user" as const,
            content: entry.text,
            timestamp: startedAt,
          })),
        },
        {
          maxTokens: request.maxTokens,
          reasoning: request.reasoning,
          signal: request.signal,
        },
      );
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        throw new TitleError(
          message.errorMessage ?? `the title request ended ${message.stopReason}`,
        );
      }
      const text = message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("");
      if (text.trim().length === 0) throw new TitleError("the title model returned no text");
      return text;
    },
  };
}
