/**
 * Leading mark for a markdown link. Not the other product's file-icon catalog:
 * this package has no caller for that sheet. The category is enough for the glyph.
 */
import type { ReactNode, SVGProps } from "react";

export type LinkIconKind = "url" | "folder" | "code" | "image" | "document" | "other";

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "rb",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "cs",
  "php",
  "sh",
  "bash",
  "zsh",
  "sql",
  "json",
  "yaml",
  "yml",
  "toml",
  "css",
  "html",
  "md",
]);

function extension(path: string): string {
  const base = path.split("/").pop() ?? path;
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

/** A path's glyph category. Unknown paths are `other`; the renderer draws those as links. */
export function classifyLinkPath(path: string): LinkIconKind {
  const trimmed = path.replace(/\/+$/, "");
  if (trimmed.endsWith("/") || path.endsWith("/")) return "folder";
  const ext = extension(trimmed);
  if (ext === "") return "other";
  if (
    ext === "png" ||
    ext === "jpg" ||
    ext === "jpeg" ||
    ext === "gif" ||
    ext === "webp" ||
    ext === "svg"
  ) {
    return "image";
  }
  if (ext === "pdf" || ext === "txt" || ext === "csv") return "document";
  if (CODE_EXTENSIONS.has(ext)) return "code";
  return "other";
}

function Glyph({ className, children }: { className?: string | undefined; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** Current-color mark. `href` is accepted so the call site matches the renderer; the glyph does not fetch it. */
export function LinkIconMedium({
  kind,
  className,
}: {
  kind: LinkIconKind;
  href?: string | undefined;
  className?: string | undefined;
} & SVGProps<SVGSVGElement>): ReactNode {
  if (kind === "folder") {
    return (
      <Glyph className={className}>
        <path d="M2 4.5h4l1.2 1.3H14V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5Z" />
      </Glyph>
    );
  }
  if (kind === "code") {
    return (
      <Glyph className={className}>
        <path d="M6 4.5 2.5 8 6 11.5M10 4.5 13.5 8 10 11.5" />
      </Glyph>
    );
  }
  return (
    <Glyph className={className}>
      <circle cx="8" cy="8" r="5.25" />
      <path d="M2.75 8h10.5M8 2.75c1.6 1.7 2.4 3.5 2.4 5.25S9.6 11.55 8 13.25C6.4 11.55 5.6 9.75 5.6 8S6.4 4.45 8 2.75Z" />
    </Glyph>
  );
}
