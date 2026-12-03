import { useId } from "react";
import type { ReactNode } from "react";

import type { CodeFileType } from "./code-file-types.ts";
import { CODE_FILE_ARTWORK, CODE_FILE_ICON_ID_TOKEN } from "./code-file-icon-artwork.ts";
import type { IconProps } from "./icons/props.ts";

/**
 * One full-colour square code-file glyph from the embedded artwork table. Each entry carries its own
 * gradient and clip ids, so the shared placeholder is replaced with a per-instance prefix: two icons
 * of the same type on one page must not share an SVG definition, and the first `url(#…)` would
 * otherwise paint from whichever instance rendered first.
 */
export function CodeFileIcon({
  type,
  size = 20,
  className,
}: IconProps & { readonly type: CodeFileType }): ReactNode {
  const instanceId = `da-code-icon-${useId().replaceAll(":", "")}`;
  const artwork = CODE_FILE_ARTWORK[type].replaceAll(CODE_FILE_ICON_ID_TOKEN, instanceId);
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 20 20"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      dangerouslySetInnerHTML={{ __html: artwork }}
    />
  );
}
