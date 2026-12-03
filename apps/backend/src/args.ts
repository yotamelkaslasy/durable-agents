export interface CliArgs {
  readonly prompt?: string;
  readonly requestId?: string;
}

/** The flags the headless backend accepts; anything else is a mistake, not a no-op. */
const KNOWN_FLAGS = new Set(["--prompt", "--request-id"]);

/**
 * Parse the headless backend flags. A value is either the next argument or inline after
 * `=`. An unknown flag, a stray positional, a repeated flag, and `--request-id` without
 * `--prompt` all fail with the message the operator needs instead of being ignored.
 */
export function parseArgs(argv: readonly string[]): CliArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === undefined) break;
    const equals = argument.indexOf("=");
    const name = equals === -1 ? argument : argument.slice(0, equals);
    if (!KNOWN_FLAGS.has(name)) {
      throw new Error(
        name.startsWith("--") ? `unknown flag: ${name}` : `unexpected argument: ${argument}`,
      );
    }
    if (values.has(name)) throw new Error(`${name} given more than once`);
    const inline = equals === -1 ? undefined : argument.slice(equals + 1);
    if (inline !== undefined) {
      if (inline.length === 0) throw new Error(`${name} needs a value`);
      values.set(name, inline);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
    values.set(name, value);
    index += 1;
  }
  const prompt = values.get("--prompt");
  const requestId = values.get("--request-id");
  if (requestId !== undefined && prompt === undefined) {
    throw new Error("--request-id needs --prompt");
  }
  return {
    ...(prompt === undefined ? {} : { prompt }),
    ...(requestId === undefined ? {} : { requestId }),
  };
}
