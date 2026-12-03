/**
 * The LSP capability seam: the single-backend holder that admits the configured extension
 * map, derives a query's language id, selects by the file's final extension and dispatches
 * the closed operation union. There is one backend (the vtsls stdio pool); selection is a
 * per-query extension lookup, never a provider registry. The seam publishes the backend's
 * replacement and leaves every teardown to the composition root, so a settings swap can
 * close the old pool after the new one is serving.
 *
 * @module @durable-agents/host-lsp/service
 */

import { LspError } from "./errors.js";
import type {
  LspBackend,
  LspProviderQuery,
  LspQueryResult,
  LspRequest,
  LspService,
} from "./types.js";

/**
 * Extract a file's final extension as a normalized, lowercase, leading-dot key (e.g.
 * Foo.TS → .ts, foo.d.ts → .ts). Returns '' for a name with no extension or a
 * leading-dot dotfile (.bashrc), which no route ever matches. Splits on both / and
 * backslash so a caller's path separator does not change the result.
 * @param filePath - the source path to inspect.
 * @returns the normalized extension, or '' when there is none.
 */
export function finalExtension(filePath: string): string {
  const lastSlash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const base = lastSlash >= 0 ? filePath.slice(lastSlash + 1) : filePath;
  const dot = base.lastIndexOf(".");
  // dot <= 0 covers both "no dot" (-1) and a leading-dot dotfile (0): neither has an extension.
  if (dot <= 0) return "";
  return base.slice(dot).toLowerCase();
}

/** A well-formed normalized extension: a dot followed by one or more non-dot, non-separator chars. */
const EXTENSION_PATTERN = /^\.[^./\\]+$/;

/** One selection route: the language id to synchronize a document with. */
interface Route {
  readonly languageId: string;
}

/** Lowercase an extension and ensure it carries a leading dot; EXTENSION_PATTERN rejects the rest. */
function normalizeExtension(ext: string): string {
  const lower = ext.toLowerCase();
  return lower.startsWith(".") ? lower : "." + lower;
}

/** The seam implementation. Construct through createLspService. */
class SingleBackendSeam implements LspService {
  private backend: LspBackend | undefined;
  private routes: ReadonlyMap<string, Route> = new Map();

  setBackend(backend: LspBackend | undefined): LspBackend | undefined {
    // Validate the whole extension map BEFORE publishing anything: an invalid map must
    // leave the live backend serving (fail-loud, all-or-nothing).
    const pending = new Map<string, Route>();
    if (backend !== undefined) {
      const entries = Object.entries(backend.extensionToLanguage);
      if (entries.length === 0) {
        throw new Error("lsp: the backend maps no file extensions");
      }
      for (const [rawExt, languageId] of entries) {
        const ext = normalizeExtension(rawExt);
        if (!EXTENSION_PATTERN.test(ext)) {
          throw new Error('lsp: the backend maps an invalid extension "' + rawExt + '"');
        }
        if (languageId.trim() === "") {
          throw new Error('lsp: the backend maps extension "' + ext + '" to an empty language id');
        }
        if (pending.has(ext)) {
          throw new Error('lsp: the backend maps extension "' + ext + '" more than once');
        }
        pending.set(ext, { languageId });
      }
    }
    const previous = this.backend;
    this.backend = backend;
    this.routes = pending;
    return previous;
  }

  async query(request: LspRequest, signal?: AbortSignal): Promise<LspQueryResult> {
    const backend = this.backend;
    if (backend === undefined) {
      throw new LspError(
        "no language server is configured; settings.lsp.vtsls must name one",
        "LSP_UNAVAILABLE",
      );
    }
    const extension = finalExtension(request.filePath);
    const route = this.routes.get(extension);
    if (route === undefined) {
      throw new LspError(
        'no LSP server handles "' +
          request.filePath +
          '": settings.lsp.vtsls.extensionToLanguage has no "' +
          extension +
          '" entry',
        "LSP_UNAVAILABLE",
      );
    }
    const resolved: LspProviderQuery = { ...request, languageId: route.languageId };
    return backend.query(resolved, signal);
  }
}

/**
 * Construct the one LSP seam the host composes its backend against.
 * @returns the empty seam; a query with no published backend throws LSP_UNAVAILABLE.
 */
export function createLspService(): LspService {
  return new SingleBackendSeam();
}
