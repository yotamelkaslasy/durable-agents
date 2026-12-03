import { existsSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { fileURLToPath } from "node:url";

/** The marker every checkout of this workspace carries at its root. */
const WORKSPACE_MARKER = "pnpm-workspace.yaml";

/**
 * The durable-agents checkout this host runs from: the nearest ancestor of `moduleUrl`
 * that carries the workspace marker.
 *
 * The host serves the product, not a development harness, but it also offers `reload_host`
 * under the `selfdev` supervisor and its own docs name source paths; a model asked to
 * change this application needs the root it is running from. The root is a runtime-context
 * fact, never a prompt section, so moving the checkout never rewrites a logged prompt.
 *
 * Returns undefined outside a checkout (a packaged install): the context then renders
 * away, exactly as the Web-GUI section does when no page URL is configured.
 */
export function resolveImplementationRoot(moduleUrl: string = import.meta.url): string | undefined {
  let current = dirname(fileURLToPath(moduleUrl));
  const { root } = parse(current);
  for (;;) {
    if (existsSync(join(current, WORKSPACE_MARKER))) return current;
    if (current === root) return undefined;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}
