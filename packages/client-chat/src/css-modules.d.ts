/** CSS Modules are compiled by Vite. Under Vitest the map may be empty; tests assert behaviour, not class names. */
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

/** Vendored by `ui-primitives` for KaTeX markdown; TS only needs the side-effect import declared. */
declare module "katex/dist/katex.min.css";
