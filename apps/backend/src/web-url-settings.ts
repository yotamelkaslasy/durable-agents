/** The page origin `start` serves the app on: the value when nothing configures another. */
export const DEFAULT_WEB_URL = "http://127.0.0.1:3000";

/** The pinned Vite origin `dev` and `selfdev` serve the page on. */
export const DEV_WEB_URL = "http://localhost:5173";

/** Set by the `dev` and `selfdev` scripts: the run mode whose page is Vite's dev server. */
const DEV_MODE_ENV = "DURABLE_AGENTS_DEV";

/**
 * The optional `DURABLE_AGENTS_WEB_URL` configuration. This host serves no page itself, so
 * the model-facing Web GUI URL is configuration, never a fact learned from a connection: a
 * page's `Origin` header is transport metadata. Unset or empty means "the run mode's own
 * origin"; a malformed value fails startup rather than silently naming a wrong origin.
 */
export function webUrlFromEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const raw = env["DURABLE_AGENTS_WEB_URL"];
  if (raw === undefined) return undefined;
  const value = raw.trim();
  if (value === "") return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new TypeError("DURABLE_AGENTS_WEB_URL must be an absolute http(s) URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("DURABLE_AGENTS_WEB_URL must be an absolute http(s) URL");
  }
  return value;
}

/**
 * The page origin the runtime context names: the configured value, else the origin the run
 * mode advertises. `dev` and `selfdev` serve the page from the pinned Vite origin; `start`
 * serves it on {@link DEFAULT_WEB_URL}. Nothing here observes a connection, so the same run
 * mode names the same origin before and after a restart.
 */
export function resolveWebUrl(env: Readonly<Record<string, string | undefined>>): string {
  return webUrlFromEnvironment(env) ?? (env[DEV_MODE_ENV] === "1" ? DEV_WEB_URL : DEFAULT_WEB_URL);
}
