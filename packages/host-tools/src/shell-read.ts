import { isAbsolute, join } from "node:path";

/**
 * The files the simple reads in one shell command actually read.
 *
 * A shell command is not a file tool: `sed -n '1,80p' x.ts` prints a slice, `grep x.ts`
 * prints matches, and anything after a pipe is not a read of the file at all. This parser
 * answers one question for the observation gate — "did this command hand the model this
 * file?" — and answers `[]` for everything it cannot be certain about, which leaves the
 * gate's previous behaviour in place.
 *
 * A command list is read segment by segment: `;` and `&&` separate reads, one `cd <dir>`
 * segment retargets the reads after it, and an `echo` segment is a separator a reader typed
 * (`cat a; echo ====; cat b`). Every other segment must itself be one of the recognised
 * shapes — `cat`, `nl`, `wc`, `head`, `tail`, and `sed -n '<range>p'` over one or more files
 * — with no redirection, no pipe, no substitution and no glob. A list with any segment the
 * parser cannot vouch for (a mutation, a pipeline, a background job) names no file at all,
 * because a command that might have written what an earlier segment read is not evidence.
 * A `cd` that is ambiguous (`-`, `~`, `$HOME`, a glob), or a second `cd`, makes the whole
 * list untrustworthy: the parser models one directory change, never a shell interpreter.
 */

/** Shell syntax that makes one simple command more than a read. */
const NOT_A_SIMPLE_READ = /[|&<>`$\n\r*?[\]]/;

/** The verbs whose non-flag operands are files they read. */
const FILE_VERBS: ReadonlySet<string> = new Set(["cat", "nl", "wc"]);

/** Split one command line into words, honouring the two quoting forms. */
function words(command: string): readonly string[] {
  const out: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (const character of command) {
    if (quote !== undefined) {
      if (character === quote) quote = undefined;
      else current += character;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (current.length > 0) {
        out.push(current);
        current = "";
      }
      continue;
    }
    current += character;
  }
  // An unbalanced quote is a shell syntax error; nothing about it is a read.
  if (quote !== undefined) return [];
  if (current.length > 0) out.push(current);
  return out;
}

/** A word the command passes as an option rather than a path. */
function isOption(word: string): boolean {
  return word.startsWith("-") && word !== "-";
}

/** The option letters each plain verb may carry without changing what it reads. */
const PLAIN_FLAGS: ReadonlyMap<string, RegExp> = new Map([
  ["cat", /^-[nbseATv]+$/],
  ["nl", /^$/],
  ["wc", /^-[lwcm]+$/],
]);

/** The file operands of `cat`, `nl` and `wc`: their own known flags, then files. */
function plainFiles(verb: string, operands: readonly string[]): readonly string[] {
  const allowed = PLAIN_FLAGS.get(verb) as RegExp;
  const files: string[] = [];
  for (const operand of operands) {
    if (operand === "-") return [];
    if (!isOption(operand)) {
      files.push(operand);
      continue;
    }
    if (!allowed.test(operand)) return [];
  }
  return files;
}

/** The file operands of `head` and `tail`: `-n N`, `-c N`, `-N`, `--lines=N`, then files. */
function headTailFiles(operands: readonly string[]): readonly string[] {
  let index = 0;
  while (index < operands.length) {
    const operand = operands[index] as string;
    if (!isOption(operand)) break;
    if (/^-\d+$/.test(operand) || /^--(lines|bytes)=\d+$/.test(operand)) {
      index += 1;
      continue;
    }
    // A count flag takes its number as the next word.
    if ((operand === "-n" || operand === "-c") && /^\d+$/.test(operands[index + 1] ?? "")) {
      index += 2;
      continue;
    }
    return [];
  }
  const files = operands.slice(index);
  if (files.length === 0 || files.some((file) => isOption(file) || file === "-")) return [];
  return files;
}

/** The file operands of `sed -n '<range>p'`: a print range and no other script. */
function sedFiles(operands: readonly string[]): readonly string[] {
  if (operands[0] !== "-n") return [];
  const script = operands[1];
  if (script === undefined || !/^[0-9,]+p$/.test(script)) return [];
  const files = operands.slice(2);
  if (files.length === 0 || files.some((file) => isOption(file) || file === "-")) return [];
  return files;
}

/**
 * Split one command on `;` and `&&`, refusing the operators this parser does not model.
 * A quoted separator belongs to the word it is inside, and an unbalanced quote or a
 * newline is a command the tokeniser cannot be trusted with.
 */
function commandList(command: string): readonly string[] | undefined {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | undefined;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index] as string;
    if (quote !== undefined) {
      current += character;
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === "'" || character === '"') {
      quote = character;
      current += character;
      continue;
    }
    if (character === "\n" || character === "\r") return undefined;
    if (character === ";") {
      segments.push(current);
      current = "";
      continue;
    }
    if (character === "&") {
      // Only the list operator is understood; a lone `&` backgrounds a job this parser
      // cannot see the end of.
      if (command[index + 1] !== "&") return undefined;
      segments.push(current);
      current = "";
      index += 1;
      continue;
    }
    // A pipeline (or `||`): what the last command sees is not what the first one read.
    if (character === "|") return undefined;
    current += character;
  }
  if (quote !== undefined) return undefined;
  segments.push(current);
  return segments;
}

/**
 * The files one shell command reads, or none when any segment is not the simple shape this
 * parser recognises. A `cd` applies to the segments after it, `echo` separates, and a
 * command that names no file, or that could write anywhere, answers `[]`.
 */
export function shellReadPaths(command: string): readonly string[] {
  const segments = commandList(command.trim());
  if (segments === undefined) return [];
  let directory: string | undefined;
  const files: string[] = [];
  for (const segment of segments) {
    const argv = words(segment.trim());
    if (argv.length === 0) continue;
    // Check the whole segment before trusting any verb in it: a `>`/`<`/`|`/`$`/glob word
    // makes the read conditional on something this parser cannot resolve.
    if (argv.some((word) => NOT_A_SIMPLE_READ.test(word))) return [];
    const verb = argv[0] as string;
    if (verb === "cd") {
      // One directory and nothing else, at most once: a home shorthand, the previous
      // directory, or a substitution would resolve somewhere this parser cannot name, and a
      // second `cd` is a shell state change this parser does not model.
      const target = argv[1];
      if (directory !== undefined || argv.length !== 2 || target === undefined) return [];
      if (target === "-" || target.startsWith("~")) return [];
      directory = target;
      continue;
    }
    // `echo` neither reads nor writes a file; it is the banner between reads.
    if (verb === "echo") continue;
    const operands = argv.slice(1);
    let segmentFiles: readonly string[];
    if (FILE_VERBS.has(verb)) segmentFiles = plainFiles(verb, operands);
    else if (verb === "head" || verb === "tail") segmentFiles = headTailFiles(operands);
    else if (verb === "sed") segmentFiles = sedFiles(operands);
    else return [];
    for (const file of segmentFiles) {
      if (directory === undefined || isAbsolute(file)) files.push(file);
      else files.push(join(directory, file));
    }
  }
  return files;
}
