import type { PromptRegistry } from "@durable-agents/host-system-prompt";

/** The runtime-context attribution name of the Web GUI URL fact. */
export const WEB_SURFACE_CONTEXT_NAME = "web-surface:current";

/**
 * Register the Web GUI URL as a runtime-context contribution - never a system-prompt section.
 *
 * This host serves no page (`apps/web` is a separate process), so the URL is configuration
 * the composition root supplies. A connected page's `Origin` header is transport metadata
 * and never becomes the model-facing fact: deriving it from a connection made the value
 * depend on whether a browser was attached, which no committed entry reconstructs after a
 * restart. `undefined` contributes no fact, exactly as an unconfigured host does.
 */
export function registerWebSurfaceContext(
  prompt: PromptRegistry,
  webUrl: string | undefined,
): void {
  const fixed = webUrl?.trim();
  if (webUrl !== undefined && fixed === "") {
    throw new TypeError("the Web GUI URL must be a non-empty string");
  }
  prompt.context({
    name: WEB_SURFACE_CONTEXT_NAME,
    order: prompt.getContextOrder("WEB_SURFACE"),
    // JSON-quoted like the working-directory line; `interpolate: false` so a URL containing
    // braces is never read as a prompt variable reference.
    text: () =>
      fixed === undefined ? "" : `Current durable-agents Web GUI URL: ${JSON.stringify(fixed)}.`,
    interpolate: false,
  });
}
