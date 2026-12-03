/**
 * The LSP Settings form's draft vocabulary and its one pure parser. The host owns the
 * config's rules (and re-validates at the wire); this module only converts the form's
 * line-oriented text into the one `settings.lsp.vtsls` object and names the first field it
 * could not read. Keeping it pure lets the page test its parse without a transport and
 * keeps the host's validation the real admission gate.
 */
import { LSP_TIMER_MAX_MS, type JsonValue, type LspVtslsSettings } from "@durable-agents/contracts";

/** The one server's editable form values. Optional fields are blank when absent. */
export interface LspServerDraft {
  readonly command: string;
  /** One argument per line. */
  readonly args: string;
  /** One `extension = languageId` entry per line. */
  readonly extensions: string;
  /** One `KEY=VALUE` entry per line. */
  readonly env: string;
  readonly maxMessageBytes: string;
  readonly maxStderrBytes: string;
  readonly maxDocumentBytes: string;
  readonly shutdownTimeoutMs: string;
  readonly killGraceMs: string;
  /** Opaque JSON for `initialize`; blank means absent. */
  readonly initializationOptions: string;
  /** Opaque JSON answering `workspace/configuration`; blank means absent. */
  readonly configuration: string;
}

/** The parse result: the one complete server object, or the first field that cannot be read. */
export type LspDraftParse = { readonly server: LspVtslsSettings } | { readonly problem: string };

/** The label every refusal names, because there is exactly one server. */
const LABEL = "Language server";

/** One fresh empty draft. */
export function createLspServerDraft(): LspServerDraft {
  return {
    command: "",
    args: "",
    extensions: "",
    env: "",
    maxMessageBytes: "",
    maxStderrBytes: "",
    maxDocumentBytes: "",
    shutdownTimeoutMs: "",
    killGraceMs: "",
    initializationOptions: "",
    configuration: "",
  };
}

/** Build the one draft from the host's accepted section object. */
export function lspDraftFromServer(server: LspVtslsSettings | undefined): LspServerDraft {
  if (server === undefined) return createLspServerDraft();
  return {
    command: server.command,
    args: [...(server.args ?? [])].join("\n"),
    extensions: Object.entries(server.extensionToLanguage)
      .map(([extension, languageId]) => `${extension} = ${languageId}`)
      .join("\n"),
    env: Object.entries(server.env ?? {})
      .map(([name, value]) => `${name}=${value}`)
      .join("\n"),
    maxMessageBytes: optionalText(server.maxMessageBytes),
    maxStderrBytes: optionalText(server.maxStderrBytes),
    maxDocumentBytes: optionalText(server.maxDocumentBytes),
    shutdownTimeoutMs: optionalText(server.shutdownTimeoutMs),
    killGraceMs: optionalText(server.killGraceMs),
    initializationOptions:
      server.initializationOptions === undefined
        ? ""
        : JSON.stringify(server.initializationOptions, null, 2),
    configuration:
      server.configuration === undefined ? "" : JSON.stringify(server.configuration, null, 2),
  };
}

function optionalText(value: number | undefined): string {
  return value === undefined ? "" : String(value);
}

/** Parse the one draft into the one server object, or name the first unreadable field. */
export function parseLspDraft(draft: LspServerDraft): LspDraftParse {
  const command = draft.command.trim();
  if (command === "") return { problem: `${LABEL}: a command is required.` };

  const extensions = parseExtensions(draft.extensions);
  if ("problem" in extensions) return extensions;

  const args = lines(draft.args);
  const env = parseEnv(draft.env);
  if ("problem" in env) return env;

  const maxMessageBytes = optionalPositiveInteger(draft.maxMessageBytes, "maxMessageBytes");
  if ("problem" in maxMessageBytes) return maxMessageBytes;
  const maxStderrBytes = optionalPositiveInteger(draft.maxStderrBytes, "maxStderrBytes");
  if ("problem" in maxStderrBytes) return maxStderrBytes;
  const maxDocumentBytes = optionalPositiveInteger(draft.maxDocumentBytes, "maxDocumentBytes");
  if ("problem" in maxDocumentBytes) return maxDocumentBytes;
  const shutdownTimeoutMs = optionalTimer(draft.shutdownTimeoutMs, "shutdownTimeoutMs");
  if ("problem" in shutdownTimeoutMs) return shutdownTimeoutMs;
  const killGraceMs = optionalTimer(draft.killGraceMs, "killGraceMs");
  if ("problem" in killGraceMs) return killGraceMs;

  const initializationOptions = optionalJson(draft.initializationOptions, "initializationOptions");
  if ("problem" in initializationOptions) return initializationOptions;
  const configuration = optionalJson(draft.configuration, "configuration");
  if ("problem" in configuration) return configuration;

  return {
    server: {
      command,
      extensionToLanguage: extensions.values,
      ...(args.length === 0 ? {} : { args }),
      ...(Object.keys(env.values).length === 0 ? {} : { env: env.values }),
      ...(maxMessageBytes.value === undefined ? {} : { maxMessageBytes: maxMessageBytes.value }),
      ...(maxStderrBytes.value === undefined ? {} : { maxStderrBytes: maxStderrBytes.value }),
      ...(maxDocumentBytes.value === undefined ? {} : { maxDocumentBytes: maxDocumentBytes.value }),
      ...(shutdownTimeoutMs.value === undefined
        ? {}
        : { shutdownTimeoutMs: shutdownTimeoutMs.value }),
      ...(killGraceMs.value === undefined ? {} : { killGraceMs: killGraceMs.value }),
      ...(initializationOptions.value === undefined
        ? {}
        : { initializationOptions: initializationOptions.value }),
      ...(configuration.value === undefined ? {} : { configuration: configuration.value }),
    },
  };
}

/** Non-blank lines, trimmed in place; an argument is one line, never shell-quoted. */
function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** One `extension = languageId` per line; a missing leading dot is accepted and added. */
function parseExtensions(
  text: string,
): { readonly values: Record<string, string> } | { readonly problem: string } {
  // Operator input is a key here too; a Map keeps `constructor` an ordinary extension name.
  const values = new Map<string, string>();
  for (const line of lines(text)) {
    const separator = line.indexOf("=");
    if (separator <= 0) {
      return {
        problem: `${LABEL}: every extension line needs \`extension = languageId\` (got "${line}").`,
      };
    }
    const rawExtension = line.slice(0, separator).trim().toLowerCase();
    const languageId = line.slice(separator + 1).trim();
    const extension = rawExtension.startsWith(".") ? rawExtension : `.${rawExtension}`;
    if (!/^\.[^./\\]+$/.test(extension)) {
      return { problem: `${LABEL}: "${rawExtension}" is not a usable extension.` };
    }
    if (languageId === "") {
      return { problem: `${LABEL}: extension ${extension} needs a language id.` };
    }
    if (values.has(extension)) {
      return { problem: `${LABEL}: extension ${extension} is listed twice.` };
    }
    values.set(extension, languageId);
  }
  if (values.size === 0) {
    return { problem: `${LABEL}: at least one extension is required.` };
  }
  return { values: Object.fromEntries(values) };
}

/** One `KEY=VALUE` per line; the value keeps every character after the first `=`. */
function parseEnv(
  text: string,
): { readonly values: Record<string, string> } | { readonly problem: string } {
  const values = new Map<string, string>();
  for (const line of lines(text)) {
    const separator = line.indexOf("=");
    if (separator <= 0) {
      return {
        problem: `${LABEL}: every environment line needs \`KEY=VALUE\` (got "${line}").`,
      };
    }
    const name = line.slice(0, separator).trim();
    if (name === "") return { problem: `${LABEL}: an environment name is required.` };
    if (values.has(name)) {
      return { problem: `${LABEL}: environment name ${name} is listed twice.` };
    }
    values.set(name, line.slice(separator + 1));
  }
  return { values: Object.fromEntries(values) };
}

type ParsedInteger = { readonly value: number | undefined } | { readonly problem: string };

/** Blank is absent; otherwise a positive safe integer. */
function optionalPositiveInteger(text: string, field: string): ParsedInteger {
  const raw = text.trim();
  if (raw === "") return { value: undefined };
  if (!/^[1-9]\d*$/.test(raw)) {
    return { problem: `${LABEL}: ${field} must be a positive whole number.` };
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    return { problem: `${LABEL}: ${field} is too large.` };
  }
  return { value };
}

/** Blank is absent; otherwise a whole millisecond budget within Node's timer range. */
function optionalTimer(text: string, field: string): ParsedInteger {
  const parsed = optionalPositiveInteger(text, field);
  if ("problem" in parsed || parsed.value === undefined) return parsed;
  if (parsed.value > LSP_TIMER_MAX_MS) {
    return { problem: `${LABEL}: ${field} must be no greater than ${String(LSP_TIMER_MAX_MS)}.` };
  }
  return parsed;
}

type ParsedJson = { readonly value: JsonValue | undefined } | { readonly problem: string };

/** Blank is absent; otherwise the text must be a complete JSON value. */
function optionalJson(text: string, field: string): ParsedJson {
  const raw = text.trim();
  if (raw === "") return { value: undefined };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      problem: `${LABEL}: ${field} must be JSON (${error instanceof Error ? error.message : String(error)}).`,
    };
  }
  if (!isJsonValue(parsed)) {
    return { problem: `${LABEL}: ${field} must be a JSON value.` };
  }
  return { value: parsed };
}

/** The JSON value boundary: no undefined, bigint, function or non-finite number. */
function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value !== "object") return false;
  return Object.values(value).every(isJsonValue);
}
