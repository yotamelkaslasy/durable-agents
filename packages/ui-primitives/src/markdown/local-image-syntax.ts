import type { Root, RootContent, PhrasingContent } from "mdast";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "svg",
]);

function isImagePath(value: string): boolean {
  const name = value.split(/[\\/]/u).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export function recoverLocalImages(root: Root, source: string): Root {
  const visit = (node: Root | RootContent): void => {
    if (node.type === "paragraph" && node.children.length === 1) {
      const [child] = node.children as [PhrasingContent];
      if (
        child.type === "text" &&
        child.position !== undefined &&
        source.slice(child.position.start.offset, child.position.end.offset) === child.value
      ) {
        const pattern =
          /^!\[([^\]\n]*)\]\(((?:\/(?!\/)|\.{1,2}\/|[a-z]:[\\/])[^\n<>()[\]"']+\.[a-z\d]+)\)$/iu;
        const match = pattern.exec(child.value) as [string, string, string] | null;
        if (match !== null && match[2].includes(" ") && isImagePath(match[2])) {
          node.children = [
            { type: "image", alt: match[1], url: match[2], position: child.position },
          ];
        }
      }
    } else if ("children" in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(root);
  return root;
}
