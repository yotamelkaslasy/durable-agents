import { relative } from "node:path";
import type { JsonValue, ToolContext } from "./types.js";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type { ToolRegistration } from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import { textOutput } from "./text-output.js";

/**
 * The secret-path predicate, ported from the reference's
 * `packages/shell/shell-policy/src/data.ts:25-41` and widened with the credential
 * locations a local coding agent plausibly meets: cloud and registry config, SSH
 * private keys copied out of `.ssh`, direnv/env and pgpass files, and the
 * key-material extensions. Matching is case-neutral, so `.ENV` on a
 * case-insensitive filesystem is the same refusal as `.env`.
 *
 * The gate below and `present` run it lexically before resolution and again on the
 * canonical target, so a secret is named as a secret rather than as a missing file.
 */
export function isSecretEnvPath(value: string): boolean {
  const parts = value.replaceAll("\\", "/").toLowerCase().split("/");
  const base = parts.pop() ?? "";
  if (base === ".env.example") return false;
  if (base === ".git" || base === ".ssh") return true;
  if (parts.some((part) => part === ".git" || part === ".ssh")) return true;
  // Cloud and registry config hold tokens under an ordinary file name.
  if (base === "config.json" && parts.includes(".docker")) return true;
  if (base === "config" && (parts.includes(".aws") || parts.includes(".kube"))) return true;
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base === ".npmrc" ||
    base === ".netrc" ||
    base === ".pypirc" ||
    base === ".git-credentials" ||
    base === ".envrc" ||
    base === ".pgpass" ||
    base === "credentials" ||
    base === "credentials.json" ||
    base === "secrets.json" ||
    base === "secrets.yaml" ||
    base === "secrets.yml" ||
    base === "application_default_credentials.json" ||
    // A private key copied out of `.ssh` keeps only its bare name.
    base === "id_rsa" ||
    base === "id_ed25519" ||
    base === "id_ecdsa" ||
    base === "id_dsa" ||
    /\.(?:pem|key|p12|pfx|keystore|p8|jks|tfstate)$/.test(base)
  );
}

/** The refusal code a gated `read`/`write`/`edit` returns. */
export const SECRET_PATH_REFUSAL = "secret_path";

/** The `path` argument `read`, `write` and `edit` share, or undefined for another shape. */
function requestedPath(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null) return undefined;
  const path = (args as { path?: unknown }).path;
  return typeof path === "string" ? path : undefined;
}

/**
 * Whether the path a tool was asked for is a secret: lexical first (so a secret is
 * named as a secret even when it does not resolve), then the canonical target
 * relative to the workspace (so an alias or a symlink cannot hide it).
 */
async function isRefusedSecretPath(
  path: string,
  env: ExecutionEnv,
  context: ToolContext,
): Promise<boolean> {
  if (isSecretEnvPath(path)) return true;
  if (env.cwd.length === 0) return false;
  const canonical = await env.canonicalPath(path, context);
  // A path the environment cannot resolve is the tool's own error to report.
  if (!canonical.ok) return false;
  return isSecretEnvPath(relative(env.cwd, canonical.value));
}

/**
 * Refuse `read`, `write` and `edit` on a secret path before the tool runs. These
 * are the tools that put file text into the transcript and the model's context, so
 * the policy `present` already applies has to sit here too; `bash` stays ungated
 * because a command string cannot be filtered reliably. The refusal is an ordinary
 * error result, never a throw, and it is total for the same reason every wrapper
 * in this directory is: a throwing wrapper drops its target tool.
 */
export function withSecretPathRefusal<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
): ToolRegistration<TParameters, TDetails> {
  return {
    ...tool,
    async execute(args, api, context) {
      const path = requestedPath(args);
      if (path === undefined || api.env === undefined) {
        return tool.execute(args, api, context);
      }
      let refused = false;
      try {
        refused = await isRefusedSecretPath(path, api.env, context);
      } catch {
        // A failed policy check never hides the tool's own answer.
        refused = false;
      }
      if (!refused) return tool.execute(args, api, context);
      const error = `Cannot ${tool.name} ${path}: the workspace policy refuses that path`;
      const details: JsonValue = { code: SECRET_PATH_REFUSAL, error };
      return { output: textOutput(error), isError: true, details: details as TDetails };
    },
  };
}
