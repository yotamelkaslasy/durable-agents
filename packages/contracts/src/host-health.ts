import { Type } from "typebox";

/** Process-owned runtime phases; this is never a browser-generated identity. */
export const RECOVERY_PHASES = [
  "append",
  "sync",
  "rollback",
  "replay",
  "admission",
  "open",
  "preserving",
  "stopping",
  "notifying",
  "cleanup",
] as const;
export type RecoveryPhase = (typeof RECOVERY_PHASES)[number];

export const HOST_FAILURE_CODES = [
  "SESSION_JOURNAL_APPEND_FAILED",
  "SESSION_JOURNAL_RECOVERY_FAILED",
  "HOST_RECOVERY_OPEN_FAILED",
  "HOST_RECOVERY_DRAIN_FAILED",
  "HOST_RECOVERY_CLEANUP_INCOMPLETE",
  "SESSION_JOURNAL_SYNC_FAILED",
  "HOST_UNCLEAN_SHUTDOWN",
  "HOST_RUNTIME_FAILED",
] as const;

export type HostFailure = (
  | { readonly file: string; readonly field?: never }
  | { readonly field: string; readonly file?: never }
) & { readonly diagnostic: string } & (
    | {
        readonly code: "SESSION_JOURNAL_APPEND_FAILED";
        readonly attempts: 1 | 2 | 3;
        readonly phase?: never;
      }
    | {
        readonly code:
          | "SESSION_JOURNAL_RECOVERY_FAILED"
          | "HOST_RECOVERY_OPEN_FAILED"
          | "HOST_RECOVERY_DRAIN_FAILED"
          | "HOST_RECOVERY_CLEANUP_INCOMPLETE";
        readonly phase: RecoveryPhase;
        readonly attempts?: never;
      }
    | {
        readonly code:
          | "SESSION_JOURNAL_SYNC_FAILED"
          | "HOST_UNCLEAN_SHUTDOWN"
          | "HOST_RUNTIME_FAILED";
        readonly attempts?: never;
        readonly phase?: never;
      }
  );
export type HostFailureCode = HostFailure["code"];

/** UUIDs are process-issued; accept RFC 4122 version 1-8 and variant bits only. */
export const RecoveryUuidSchema = Type.String({
  pattern:
    "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",
});
const diagnostic = Type.String({ maxLength: 400, pattern: "^[^\\x00-\\x1f\\x7f-\\x9f]*$" });
const file = Type.String({
  minLength: 1,
  maxLength: 4096,
  pattern: "^[^\\x00-\\x1f\\x7f-\\x9f]*$",
});
const field = Type.String({
  minLength: 1,
  maxLength: 128,
  pattern: "^[^\\x00-\\x1f\\x7f-\\x9f]*$",
});
const phase = Type.Union(RECOVERY_PHASES.map((value) => Type.Literal(value)));
const failureParts = [
  {
    code: Type.Literal("SESSION_JOURNAL_APPEND_FAILED"),
    attempts: Type.Union([Type.Literal(1), Type.Literal(2), Type.Literal(3)]),
  },
  {
    code: Type.Union([
      Type.Literal("SESSION_JOURNAL_RECOVERY_FAILED"),
      Type.Literal("HOST_RECOVERY_OPEN_FAILED"),
      Type.Literal("HOST_RECOVERY_DRAIN_FAILED"),
      Type.Literal("HOST_RECOVERY_CLEANUP_INCOMPLETE"),
    ]),
    phase,
  },
  {
    code: Type.Union([
      Type.Literal("SESSION_JOURNAL_SYNC_FAILED"),
      Type.Literal("HOST_UNCLEAN_SHUTDOWN"),
      Type.Literal("HOST_RUNTIME_FAILED"),
    ]),
  },
] as const;

/** Exactly one location and exactly the fields prescribed for this failure code. */
export const HostFailureSchema = Type.Union(
  failureParts.flatMap((part) => [
    Type.Object({ ...part, file, diagnostic }, { additionalProperties: false }),
    Type.Object({ ...part, field, diagnostic }, { additionalProperties: false }),
  ]),
);

export type HostHealthView =
  | { readonly kind: "ready"; readonly generation: string }
  | {
      readonly kind: "unavailable";
      readonly generation: string;
      readonly failure: HostFailure;
      readonly recoveryAllowed: true;
      readonly recoveryToken: string;
    }
  | {
      readonly kind: "unavailable";
      readonly generation: string;
      readonly failure: HostFailure;
      readonly recoveryAllowed: false;
      readonly recoveryToken?: never;
    }
  | {
      readonly kind: "recovering";
      readonly generation: string;
      readonly failure: HostFailure;
      readonly recoveryToken: string;
    }
  | { readonly kind: "closing"; readonly generation: string };

export const HostHealthViewSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("ready"), generation: RecoveryUuidSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("unavailable"),
      generation: RecoveryUuidSchema,
      failure: HostFailureSchema,
      recoveryAllowed: Type.Literal(true),
      recoveryToken: RecoveryUuidSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("unavailable"),
      generation: RecoveryUuidSchema,
      failure: HostFailureSchema,
      recoveryAllowed: Type.Literal(false),
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("recovering"),
      generation: RecoveryUuidSchema,
      failure: HostFailureSchema,
      recoveryToken: RecoveryUuidSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("closing"), generation: RecoveryUuidSchema },
    { additionalProperties: false },
  ),
]);

export interface HostRecoveryRequest {
  readonly expectedGeneration: string;
  readonly recoveryToken: string;
}
export const HostRecoveryRequestSchema = Type.Object(
  { expectedGeneration: RecoveryUuidSchema, recoveryToken: RecoveryUuidSchema },
  { additionalProperties: false },
);

export type HostRecoveryOutcome =
  | { readonly kind: "ready"; readonly generation: string }
  | { readonly kind: "failed"; readonly failure: HostFailure }
  | { readonly kind: "cancelled"; readonly reason: "shutdown" };
export const HostRecoveryOutcomeSchema = Type.Union([
  Type.Object(
    { kind: Type.Literal("ready"), generation: RecoveryUuidSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("failed"), failure: HostFailureSchema },
    { additionalProperties: false },
  ),
  Type.Object(
    { kind: Type.Literal("cancelled"), reason: Type.Literal("shutdown") },
    { additionalProperties: false },
  ),
]);

export type HostRecoveryResult =
  | { readonly kind: "accepted"; readonly fromGeneration: string; readonly recoveryToken: string }
  | {
      readonly kind: "settled";
      readonly fromGeneration: string;
      readonly recoveryToken: string;
      readonly outcome: HostRecoveryOutcome;
    }
  | {
      readonly kind: "refused";
      readonly code: "HOST_RUNTIME_STALE" | "HOST_RECOVERY_NOT_ALLOWED";
      readonly field:
        | "expectedGeneration"
        | "recoveryToken"
        | "health.kind"
        | "health.recoveryAllowed";
      readonly diagnostic: string;
    };
export const HostRecoveryResultSchema = Type.Union([
  Type.Object(
    {
      kind: Type.Literal("accepted"),
      fromGeneration: RecoveryUuidSchema,
      recoveryToken: RecoveryUuidSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("settled"),
      fromGeneration: RecoveryUuidSchema,
      recoveryToken: RecoveryUuidSchema,
      outcome: HostRecoveryOutcomeSchema,
    },
    { additionalProperties: false },
  ),
  Type.Object(
    {
      kind: Type.Literal("refused"),
      code: Type.Union([
        Type.Literal("HOST_RUNTIME_STALE"),
        Type.Literal("HOST_RECOVERY_NOT_ALLOWED"),
      ]),
      field: Type.Union([
        Type.Literal("expectedGeneration"),
        Type.Literal("recoveryToken"),
        Type.Literal("health.kind"),
        Type.Literal("health.recoveryAllowed"),
      ]),
      diagnostic,
    },
    { additionalProperties: false },
  ),
]);
