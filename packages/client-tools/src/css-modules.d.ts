/** CSS Modules are compiled by Vite. Under Vitest the map may be empty; tests assert behaviour, not class names. */
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

/**
 * `ui-primitives` is consumed from source, so its markdown renderer's katex sheet is part of
 * this package's type program too. The UI package declares the same shim for its own check.
 */
declare module "katex/dist/katex.min.css";
