import { Type } from "typebox";

/**
 * The file-effect sandbox vocabulary, shared by the settings document and every host
 * package that resolves or enforces a policy.
 *
 * The names are upstream's (`packages/sandbox/sandbox/src/index.ts` at the pin): the mode
 * governs **file effects only** — network and process visibility are outside it. A
 * deployment's standing mode is `settings.sandbox.defaultMode`; an approved
 * `danger-full-access` escalation applies to one command only.
 */

/** Every sandbox mode. A closed union: a value outside it never reaches a stored setting. */
export const SANDBOX_MODES = ["read-only", "workspace-write", "danger-full-access"] as const;

/** One file-effect sandbox mode. */
export type SandboxMode = (typeof SANDBOX_MODES)[number];

/**
 * The mode a host applies when nothing narrower is configured. Upstream's shipped base bundle
 * runs `workspace-write`; `read-only` and `danger-full-access` stay explicit operator
 * choices, and `danger-full-access` is also the one-shot escalation target.
 */
export const DEFAULT_SANDBOX_MODE: SandboxMode = "workspace-write";

/** No directory is writable beyond the workspace and the platform temp areas by default. */
export const DEFAULT_ADDITIONAL_WRITABLE_ROOTS: readonly string[] = [];

/**
 * The `settings.json` `sandbox` section. There is no per-session switch yet: the
 * deployment default is the standing mode, and a command may escalate for one call.
 * The extra roots are standing exceptions to the `workspace-write` boundary; the host
 * validates them strictly at open (absolute, existing, canonical, outside its data
 * directory) and the enforcement dialects grant them only in `workspace-write`.
 */
export interface SandboxSettings {
  readonly defaultMode: SandboxMode;
  /**
   * Absolute, canonical directories a `workspace-write` command may also write under.
   * The Sandbox settings page edits the list and a write applies at the next spawn;
   * `read-only` still grants nothing and `danger-full-access` is unchanged. The array type matches the wire schema's static
   * type (`SettingsView` is served straight through); the settings store freezes the
   * resolved value, so callers still treat it as immutable.
   */
  readonly additionalWritableRoots: string[];
}

/**
 * The settings schema's mode value. The three literals are written out rather than mapped
 * from `SANDBOX_MODES`: Chord's contract generic infers the tuple exactly here, and a mapped
 * union loses that inference at the wire boundary.
 */
export const SandboxModeSchema = Type.Union([
  Type.Literal("read-only"),
  Type.Literal("workspace-write"),
  Type.Literal("danger-full-access"),
]);

/** The settings section's schema. Path validity (existence, canonical form, confinement) is a host-open check. */
export const SandboxSettingsSchema = Type.Object({
  defaultMode: SandboxModeSchema,
  additionalWritableRoots: Type.Array(Type.String({ minLength: 1 })),
});

/** Whether `value` is a sandbox mode. */
export function isSandboxMode(value: unknown): value is SandboxMode {
  return typeof value === "string" && (SANDBOX_MODES as readonly string[]).includes(value);
}
