import { Type } from "typebox";

/** One file a successful `present` call declared to the reader. */
export interface PresentedFileView {
  /** Workspace-relative, `/`-separated. Never absolute and never outside the bound root. */
  readonly path: string;
  readonly description?: string;
}

/**
 * The last declaration `present` recorded. Paths only: the tool stats a file, it never
 * reads it, so nothing here is content. Replaced whole by the next successful call.
 */
export interface PresentedView {
  readonly files: PresentedFileView[];
}

/** One file a successful `present` call declared. Paths only; never contents. */
export const PresentedFileViewSchema = Type.Object({
  path: Type.String(),
  description: Type.Optional(Type.String()),
});

/** The last successful `present` declaration. Paths, never contents. */
export const PresentedViewSchema = Type.Object({
  files: Type.Array(PresentedFileViewSchema),
});
