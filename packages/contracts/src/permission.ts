import { Type } from "typebox";

/**
 * The per-session permission presets this host enforces. They are this product's own
 * names, distinct from the sandbox's host-wide modes: `read-only` here selects this
 * preset, not the sandbox's `read-only` mode. `auto` is the default and keeps every
 * installed tool running.
 */
export const PERMISSION_PRESETS = ["read-only", "ask", "auto"] as const;

export type PermissionPresetKey = (typeof PERMISSION_PRESETS)[number];

/** One preset as the picker lists it. Host-written labels and descriptions. */
export interface PermissionPresetView {
  readonly key: PermissionPresetKey;
  readonly label: string;
  readonly description: string;
}

/** Where the stored preset came from, narrowed to what this host can say. */
export const PERMISSION_SOURCES = ["default", "session"] as const;

export type PermissionSource = (typeof PERMISSION_SOURCES)[number];

/** The session's effective permission. Absent means an old host wrote none. */
export interface PermissionView {
  readonly preset: PermissionPresetKey;
  readonly presets: PermissionPresetView[];
  readonly source?: PermissionSource;
}

/**
 * One tool call the run is waiting to decide. The `summary` is the host's own
 * one-line reason; the page never re-derives it from the arguments.
 */
export interface ApprovalRequestView {
  readonly id: string;
  readonly toolName: string;
  readonly callId: string;
  readonly summary: string;
  readonly createdAt: number;
}

const [presetReadOnly, presetAsk, presetAuto] = PERMISSION_PRESETS;

export const PermissionPresetKeySchema = Type.Union([
  Type.Literal(presetReadOnly),
  Type.Literal(presetAsk),
  Type.Literal(presetAuto),
]);

/** One preset as a settings or session picker lists it. */
export const PermissionPresetViewSchema = Type.Object({
  key: PermissionPresetKeySchema,
  label: Type.String(),
  description: Type.String(),
});

const [permissionSourceDefault, permissionSourceSession] = PERMISSION_SOURCES;

/** The session's effective permission and the presets the picker may offer. */
export const PermissionViewSchema = Type.Object({
  preset: PermissionPresetKeySchema,
  presets: Type.Array(PermissionPresetViewSchema),
  source: Type.Optional(
    Type.Union([Type.Literal(permissionSourceDefault), Type.Literal(permissionSourceSession)]),
  ),
});

/** One tool call the run is waiting to decide. */
export const ApprovalRequestViewSchema = Type.Object({
  id: Type.String(),
  toolName: Type.String(),
  callId: Type.String(),
  /** Host-written one-line reason. The page never re-derives it from the arguments. */
  summary: Type.String(),
  createdAt: Type.Number(),
});
