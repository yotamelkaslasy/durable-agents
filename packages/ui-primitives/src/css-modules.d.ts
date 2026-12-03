/** CSS Modules are compiled by Vite. Under Vitest the map may be empty; tests assert behaviour, not class names. */
declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

declare module "katex/dist/katex.min.css";
