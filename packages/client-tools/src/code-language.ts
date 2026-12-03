/**
 * The language hint for a path or a text sniff, ported unchanged from the reference's
 * `apps/web/src/features/ai/utils/code-language.ts:1-90`: one table, shared by the read
 * tool's frame and the highlighter. It is a plain extension/filename table with no
 * dependency, so it is copied verbatim.
 */
const EXTENSION_LANGUAGES: Record<string, string> = {
  apache: "apache",
  bash: "shell",
  c: "cpp",
  cc: "cpp",
  cjs: "js",
  cmake: "cmake",
  cpp: "cpp",
  cts: "ts",
  css: "css",
  cxx: "cpp",
  diff: "diff",
  ejs: "ejs",
  go: "go",
  h: "cpp",
  hh: "cpp",
  hpp: "cpp",
  htm: "html",
  html: "html",
  http: "http",
  hxx: "cpp",
  ino: "cpp",
  ipp: "cpp",
  js: "js",
  ipynb: "json",
  json: "json",
  json5: "json",
  jsonc: "json",
  jsonl: "json",
  jsx: "jsx",
  markdown: "markdown",
  md: "markdown",
  mdx: "markdown",
  mermaid: "mermaid",
  mjs: "js",
  mmd: "mermaid",
  mts: "ts",
  ndjson: "json",
  patch: "diff",
  phtml: "php",
  php: "php",
  py: "python",
  pyi: "python",
  pyw: "python",
  rest: "http",
  sh: "shell",
  sql: "sql",
  svelte: "svelte",
  toml: "toml",
  ts: "ts",
  tsrx: "tsrx",
  tsx: "tsx",
  vue: "vue",
  xhtml: "html",
  yaml: "yaml",
  yml: "yaml",
  zsh: "shell",
};

const FILENAME_LANGUAGES: Record<string, string> = {
  ".htaccess": "apache",
  "cmakelists.txt": "cmake",
  dockerfile: "dockerfile",
  "nginx.conf": "nginx",
};

export function languageForPath(path: string): string | undefined {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  if (!name) return undefined;
  if (name.startsWith(".env")) return "env";
  const byName = FILENAME_LANGUAGES[name];
  if (byName) return byName;
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : "";
  return EXTENSION_LANGUAGES[extension];
}

const TEXT_JSON_MAX_CHARS = 200_000;

export function languageForText(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > TEXT_JSON_MAX_CHARS) return undefined;
  if (!/^[[{"0-9tfn-]/.test(trimmed)) return undefined;
  try {
    JSON.parse(trimmed);
    return "json";
  } catch {
    return undefined;
  }
}
