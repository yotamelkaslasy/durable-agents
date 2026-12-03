/**
 * Ambient module declaration for `@joplin/turndown-plugin-gfm`, which ships no
 * types and has no DefinitelyTyped package. Only the composite `gfm` plugin is
 * declared; the package's individual plugins stay undeclared until something
 * imports them.
 *
 * An ambient declaration reaches only the programs that include this file, and
 * consumers of this package compile its source without its `include`. That is why
 * `web-fetch.ts`, the only importer, references this file explicitly.
 */
declare module "@joplin/turndown-plugin-gfm" {
  import type TurndownService from "turndown";

  /** The composite GitHub-flavored-markdown plugin (tables, strikethrough, task lists, highlighted code blocks). */
  export const gfm: TurndownService.Plugin;
}
