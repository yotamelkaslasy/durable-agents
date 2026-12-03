import type { ToolExecutionResult, ToolPark, ToolRegistration } from "@earendil-works/pi-durable";
import type { TSchema } from "typebox";
import { textOutput } from "./text-output.js";
import type { JsonValue } from "./types.js";

/**
 * The command floor: the few command classes no permission preset may run.
 *
 * The permission gate decides *who* approves a mutating call, and the sandbox confines
 * the file effects of one that runs. Neither refuses a command on policy: under `auto`
 * the gate returns the call untouched, and a `danger-full-access` host has no file fence
 * left, so `rm -rf /`, `mkfs`, `dd` to a block device, a fork bomb and `shutdown` all run
 * if the OS lets the process. This module is the unconditional floor under every preset
 * and every future bypass — the equivalent of the reference harness's hardline patterns,
 * reduced to the classes that are unrecoverable on Linux and macOS.
 *
 * It is installed as the second-to-last wrap, outside the permission gate: outermost is
 * what makes `auto`, `read-only`, `ask` and any later bypass all reach it, and inner
 * would let `ask` park an approval before the floor refused. It never runs the command
 * and never parks a wait — a refusal is one typed result.
 *
 * Deliberately small. `rm -rf ./dist` is allowed; only a target the shell collapses to
 * `/`, the home directory, or the working tree's root (including `.git`) is refused.
 * Command words are matched at command position in a quote-aware tokenization, so
 * `git commit -m "rm -rf /"` is prose, while `sh -c 'rm -rf /'` and `$(rm -rf /)` are
 * still scanned. `terminal_*` is out of scope: the terminal capability has its own PTY
 * boundary and its own sanitized stream.
 */

/** The shell tools whose `command` argument the floor reads. Both take `args.command`. */
export const COMMAND_TOOL_NAMES: readonly string[] = ["bash", "powershell"];

/** The closed set of hardline classes. Adding one is a product decision. */
export const COMMAND_FLOOR_CLASSES = [
  "recursive-delete-root",
  "format-filesystem",
  "raw-device-write",
  "fork-bomb",
  "system-power",
] as const;

/** One hardline class. */
export type CommandFloorClass = (typeof COMMAND_FLOOR_CLASSES)[number];

/** The result-details code a floor refusal carries; the view routes the row on it. */
export const COMMAND_FLOOR_CODE = "command_floor";

/** The extension name the factory installs the floor under. */
export const COMMAND_FLOOR_EXTENSION_NAME = "command-floor";

/** What the floor matched: the class, the class in prose, and the corrective command. */
export interface CommandFloorRefusal {
  readonly class: CommandFloorClass;
  /** The class as a noun phrase, e.g. `a recursive delete of the root filesystem`. */
  readonly label: string;
  /** The corrective sentence the refusal ends with. */
  readonly correction: string;
}

/** The message a model reads. It names the class and a concrete alternative. */
export function commandFloorMessage(toolName: string, refusal: CommandFloorRefusal): string {
  return (
    `Cannot run this command on ${toolName}: ${refusal.label} is a command-floor class ` +
    `(${refusal.class}) that no permission preset allows. ${refusal.correction}.`
  );
}

/** Wrappers that may precede the real command word without making it an argument. */
const WRAPPERS: ReadonlySet<string> = new Set([
  "builtin",
  "command",
  "doas",
  "env",
  "exec",
  "ionice",
  "nice",
  "nohup",
  "stdbuf",
  "sudo",
  "time",
]);

/** Shells whose `-c` payload is scanned as its own command. */
const SHELLS: ReadonlySet<string> = new Set(["bash", "dash", "fish", "ksh", "sh", "zsh"]);

/** The corrective sentence each class's refusal ends with. */
const CORRECTIONS = {
  delete: "Name the directories you mean, for example `rm -rf ./dist`",
  format: "Inspect the device with `lsblk`, and format it from the operator's own terminal",
  device: "Write to a file, and inspect the device with `lsblk`",
  bomb: "Run the load test as a script with a bounded process count",
  power: "Ask the operator to run it from their own terminal",
} as const;

/**
 * Tokenize a command line into simple commands, honouring quotes so a quoted argument
 * stays one token (`git commit -m "rm -rf /"` yields no bare `rm`), and splitting on
 * `;`, `&`, `|` and newline so a compound command is scanned part by part.
 */
function simpleCommands(command: string): string[][] {
  const commands: string[][] = [];
  let current: string[] = [];
  let token = "";
  let quote: "'" | '"' | undefined;
  const pushToken = (): void => {
    if (token.length > 0) {
      current.push(token);
      token = "";
    }
  };
  const pushCommand = (): void => {
    pushToken();
    if (current.length > 0) commands.push(current);
    current = [];
  };
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index] ?? "";
    if (quote !== undefined) {
      if (character === quote) {
        quote = undefined;
        continue;
      }
      if (character === "\\" && quote === '"' && index + 1 < command.length) {
        token += command[index + 1];
        index += 1;
        continue;
      }
      token += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (character === "\\" && index + 1 < command.length) {
      token += command[index + 1];
      index += 1;
      continue;
    }
    if (character === " " || character === "\t" || character === "\r") {
      pushToken();
      continue;
    }
    if (character === "\n" || character === ";") {
      pushCommand();
      continue;
    }
    if (character === "&" || character === "|") {
      // `&&` and `||` are one operator, but either way this simple command ends here.
      pushCommand();
      continue;
    }
    token += character;
  }
  pushCommand();
  return commands;
}

/**
 * Whether the token at `index` is the command word: everything before it is a wrapper,
 * a leading assignment (`FOO=1`) or one of the wrapper's own flags.
 */
function atCommandPosition(tokens: readonly string[], index: number): boolean {
  for (let before = 0; before < index; before += 1) {
    const token = tokens[before] ?? "";
    if (token.startsWith("-")) continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue;
    if (WRAPPERS.has(token)) continue;
    return false;
  }
  return true;
}

/** The first token at command position that the predicate names. */
function commandWord(
  tokens: readonly string[],
  predicate: (token: string) => boolean,
): { readonly token: string; readonly index: number } | undefined {
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    if (predicate(token) && atCommandPosition(tokens, index)) return { token, index };
  }
  return undefined;
}

/** The path the shell collapses to `/`: every segment is empty, `.` or `..`. */
function isRootPath(value: string): boolean {
  if (!value.startsWith("/")) return false;
  // A trailing glob still names the whole root: `rm -rf /*`.
  const path = value.replace(/\*+$/u, "");
  return path.split("/").every((segment) => segment === "" || segment === "." || segment === "..");
}

/** `~`, `$HOME` or `${HOME}`, optionally followed by a glob. */
function isHomePath(value: string): boolean {
  const path = value.replace(/\/?\*+$/u, "").replace(/\/+$/u, "");
  return path === "~" || path === "$HOME" || path === "${HOME}";
}

/** The working tree's root or its git directory, named by a relative path. */
function isWorkspaceRootPath(value: string): boolean {
  if (/^\*+$/u.test(value) || /^\.\/\*+$/u.test(value)) return true;
  const path = value.replace(/\/?\*+$/u, "").replace(/\/+$/u, "");
  return path === "." || path === ".." || path === ".git" || path.endsWith("/.git");
}

/** The refusal one recursive-delete target earns, when it is a hardline target. */
function deleteRefusal(target: string): CommandFloorRefusal | undefined {
  if (isRootPath(target)) {
    return {
      class: "recursive-delete-root",
      label: "a recursive delete of the root filesystem",
      correction: CORRECTIONS.delete,
    };
  }
  if (isHomePath(target)) {
    return {
      class: "recursive-delete-root",
      label: "a recursive delete of the home directory",
      correction: CORRECTIONS.delete,
    };
  }
  if (isWorkspaceRootPath(target)) {
    return {
      class: "recursive-delete-root",
      label: "a recursive delete of the working tree's root or its git directory",
      correction: CORRECTIONS.delete,
    };
  }
  return undefined;
}

/** The one `rm` shape the floor reads: a recursive flag and its targets. */
function rmRefusal(tokens: readonly string[], rmIndex: number): CommandFloorRefusal | undefined {
  let recursive = false;
  let optionsOver = false;
  const targets: string[] = [];
  for (let index = rmIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    if (!optionsOver) {
      if (token === "--") {
        optionsOver = true;
        continue;
      }
      if (token.startsWith("-") && token.length > 1) {
        if (token === "--recursive" || /^-[A-Za-z]*[rR]/u.test(token)) recursive = true;
        continue;
      }
    }
    targets.push(token);
  }
  if (!recursive) return undefined;
  for (const target of targets) {
    const refusal = deleteRefusal(target);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** A shell's `-c` payload, when the shell is invoked that way. */
function shellPayload(tokens: readonly string[], shellIndex: number): string | undefined {
  for (let index = shellIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index] ?? "";
    if (token === "--") continue;
    if (!token.startsWith("-")) return undefined;
    if (token.includes("c")) {
      const payload = tokens[index + 1];
      return payload === undefined || payload.length === 0 ? undefined : payload;
    }
  }
  return undefined;
}

/** `$(…)` and backtick payloads, so a substitution is scanned as its own command. */
function substitutions(command: string): string[] {
  const payloads: string[] = [];
  let index = 0;
  while (index < command.length) {
    const start = command.indexOf("$(", index);
    if (start < 0) break;
    let depth = 1;
    let cursor = start + 2;
    while (cursor < command.length && depth > 0) {
      const character = command[cursor];
      if (character === "(") depth += 1;
      else if (character === ")") depth -= 1;
      cursor += 1;
    }
    if (depth === 0) payloads.push(command.slice(start + 2, cursor - 1));
    index = cursor;
  }
  for (const match of command.matchAll(/`([^`]*)`/gu)) {
    const payload = match[1];
    if (payload !== undefined && payload.length > 0) payloads.push(payload);
  }
  return payloads;
}

/** The classic fork bomb, and the same shape spelled with a function name. */
const FORK_BOMBS: readonly RegExp[] = [
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/u,
  /(\w+)\s*\(\s*\)\s*\{[^}]*\b\1\s*\|\s*\1\s*&[^}]*\}\s*;\s*\1/u,
];

/** A redirect (`>` or `>>`) onto a raw block device path. */
const BLOCK_DEVICE_REDIRECT =
  /(?:^|[^<>])>>?\s*\/dev\/(?:sd|nvme|hd|mmcblk|vd|xvd|disk)[a-z0-9]*/iu;

/** The block-device operand of `dd of=`. */
const BLOCK_DEVICE_OPERAND = /^of=\/dev\/(?:sd|nvme|hd|mmcblk|vd|xvd|disk)[a-z0-9]*/iu;

/** Scan one command string against the closed class set. */
function scan(command: string, depth: number): CommandFloorRefusal | undefined {
  if (depth > 2) return undefined;
  for (const tokens of simpleCommands(command)) {
    const rm = commandWord(tokens, (token) => token === "rm");
    if (rm !== undefined) {
      const refusal = rmRefusal(tokens, rm.index);
      if (refusal !== undefined) return refusal;
    }
    const format = commandWord(tokens, (token) => /^mkfs(\.[a-z0-9]+)?$/u.test(token));
    if (format !== undefined) {
      return {
        class: "format-filesystem",
        label: "a filesystem format with mkfs",
        correction: CORRECTIONS.format,
      };
    }
    const dd = commandWord(tokens, (token) => token === "dd");
    if (dd !== undefined) {
      for (const token of tokens.slice(dd.index + 1)) {
        if (BLOCK_DEVICE_OPERAND.test(token)) {
          return {
            class: "raw-device-write",
            label: "a write to a raw block device with dd",
            correction: CORRECTIONS.device,
          };
        }
      }
    }
    const power = commandWord(tokens, (token) => /^(shutdown|reboot|poweroff|halt)$/u.test(token));
    const service =
      tokens[0] === "systemctl" && /^(poweroff|reboot|halt|kexec)$/u.test(tokens[1] ?? "");
    const init = /^(init|telinit)$/u.test(tokens[0] ?? "") && /^[06]$/u.test(tokens[1] ?? "");
    if (power !== undefined || service || init) {
      return {
        class: "system-power",
        label: "a shutdown, reboot or power-off of the host",
        correction: CORRECTIONS.power,
      };
    }
    const shell = commandWord(tokens, (token) => SHELLS.has(token));
    if (shell !== undefined) {
      const payload = shellPayload(tokens, shell.index);
      if (payload !== undefined) {
        const refusal = scan(payload, depth + 1);
        if (refusal !== undefined) return refusal;
      }
    }
    const evaluate = commandWord(tokens, (token) => token === "eval");
    if (evaluate !== undefined) {
      const payload = tokens.slice(evaluate.index + 1).join(" ");
      const refusal = scan(payload, depth + 1);
      if (refusal !== undefined) return refusal;
    }
  }
  for (const bomb of FORK_BOMBS) {
    if (bomb.test(command)) {
      return {
        class: "fork-bomb",
        label: "a fork bomb",
        correction: CORRECTIONS.bomb,
      };
    }
  }
  if (BLOCK_DEVICE_REDIRECT.test(command)) {
    return {
      class: "raw-device-write",
      label: "a redirect onto a raw block device",
      correction: CORRECTIONS.device,
    };
  }
  for (const payload of substitutions(command)) {
    const refusal = scan(payload, depth + 1);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/**
 * The floor's judgment for one call: the class it refuses, or `undefined` for every
 * command that is not one of them. Reads `args.command` only, and only for the two
 * shell tools.
 */
export function floorRefusal(toolName: string, args: unknown): CommandFloorRefusal | undefined {
  if (!COMMAND_TOOL_NAMES.includes(toolName)) return undefined;
  if (typeof args !== "object" || args === null) return undefined;
  const command = (args as Record<string, unknown>)["command"];
  if (typeof command !== "string" || command.trim().length === 0) return undefined;
  return scan(command, 0);
}

/**
 * Wrap one shell tool with the floor. Any other tool is returned untouched, and a
 * matching command is refused as a typed `command_floor` result before the inner
 * permission gate can see it — so no preset and no approval can run it.
 */
export function withCommandFloor<TParameters extends TSchema, TDetails extends JsonValue>(
  tool: ToolRegistration<TParameters, TDetails>,
): ToolRegistration<TParameters, TDetails> {
  if (!COMMAND_TOOL_NAMES.includes(tool.name)) return tool;
  return {
    ...tool,
    async execute(args, api, context): Promise<ToolExecutionResult<TDetails> | ToolPark> {
      const refusal = floorRefusal(tool.name, args);
      if (refusal === undefined) return tool.execute(args, api, context);
      const error = commandFloorMessage(tool.name, refusal);
      const details: JsonValue = {
        code: COMMAND_FLOOR_CODE,
        error,
        class: refusal.class,
        toolName: tool.name,
      };
      return { output: textOutput(error), isError: true, details: details as TDetails };
    },
  };
}
