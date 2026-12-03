/**
 * One classification per installed tool, per policy family.
 *
 * The factory keeps eight judgments about a tool: whether it may overlap another call
 * (`readOnly`), whether the result boundary bounds its result (`bounded`), whether the
 * boundary's cleaning pass reaches it (`sanitized`), whether the permission gate wraps
 * it (`mutating`), whether the read-only sandbox refuses it (`fenced`), whether the
 * call's cwd follows it (`directoryFollowed`), whether the secret-path refusal wraps it
 * (`secretGated`), and whether it is one of the terminal tools that joins the gate
 * (`terminalMutating`).
 *
 * Each of these used to be a hand-maintained name list: a new tool that nobody added
 * silently skipped the gate, the boundary or a fence. They are derived from this table
 * now, and `classification.test.ts` walks the installed surface in both directions:
 * every installed tool has a verdict for every family, and every row names a tool this
 * host installs (or a tool its platform does not). A new tool fails that test until it
 * is classified, and the verdict is either an inclusion with a reason or an explicit
 * exception with a reason — silence is not a policy.
 */

/** The policy families a tool is classified against. */
export const TOOL_FAMILIES = [
  "readOnly",
  "bounded",
  "sanitized",
  "mutating",
  "fenced",
  "directoryFollowed",
  "secretGated",
  "terminalMutating",
] as const;

/** One policy family. */
export type ToolFamily = (typeof TOOL_FAMILIES)[number];

/** One tool's verdict for one family: why it is in, or why it is out. */
export type ToolVerdict = { readonly include: string } | { readonly except: string };

/** An inclusion with its one-line reason. */
function included(reason: string): ToolVerdict {
  return { include: reason };
}

/** An explicit exception with its one-line reason. */
function excepted(reason: string): ToolVerdict {
  return { except: reason };
}

/** The reasons reused by a whole group of tools, so the table stays one screen a row. */
const NOT_A_TERMINAL_TOOL = "not one of the six terminal tools";
const READS_ONLY = "reads only; it changes no file and starts no process";
const WRITES_NOT_FILES = "writes the session's own state, not a workspace file";
const NO_FILE_EFFECT = "the sandbox fence refuses file effects, and this tool has none";
const NO_PATH = "takes no path the cwd wrap would move";
const NOT_SECRET_SHAPED = "reads no path the secret-path policy owns";
const RIDES_THE_BOUNDARY = "bounded by the result boundary like every large result";
const CODEMODE_BRIDGE =
  "a code-mode model bridge a script calls; the pi-durable extension owns its result";

/**
 * The table. A row is a tool this host can install; a column is a policy family. Every
 * row carries all eight verdicts (the type enforces it), so adding a family is a
 * compile error on every row and adding a tool is a failing test.
 */
export const TOOL_CLASSIFICATIONS: Readonly<
  Record<string, Readonly<Record<ToolFamily, ToolVerdict>>>
> = {
  read: {
    readOnly: included("Pi's file text/image read"),
    bounded: excepted(
      "Pi's own 2,000-line/50 KB window; re-bounding would replace it with a second truncation",
    ),
    sanitized: included("a whole-file read still reaches the model and the journal"),
    mutating: excepted(READS_ONLY),
    fenced: excepted("the fence refuses writes, not reads"),
    directoryFollowed: included("resolves a relative path against the call's cwd"),
    secretGated: included("a secret path must not be read"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  write: {
    readOnly: excepted("creates or overwrites a file"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("creates or overwrites a file"),
    fenced: included("under read-only the sandbox refuses a file write"),
    directoryFollowed: included("resolves a relative path against the call's cwd"),
    secretGated: included("a secret path must not be written"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  memory: {
    readOnly: excepted(WRITES_NOT_FILES),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("writes the session's bounded stores, not a workspace file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  edit: {
    readOnly: excepted("rewrites a file in place"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("rewrites a file in place"),
    fenced: included("under read-only the sandbox refuses a file edit"),
    directoryFollowed: included("resolves a relative path against the call's cwd"),
    secretGated: included("a secret path must not be edited"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  bash: {
    readOnly: excepted("runs an arbitrary command"),
    bounded: included("a command's output is the boundary's main case"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("runs an arbitrary command"),
    fenced: excepted("the sandbox confines the command instead of refusing it"),
    directoryFollowed: included("a relative command resolves from the call's cwd"),
    secretGated: excepted(
      "a command string cannot be filtered reliably; the shell is the accepted residual",
    ),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  powershell: {
    readOnly: excepted("runs an arbitrary command"),
    bounded: included("a command's output is the boundary's main case"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(
      "the gate's list names write/edit/bash; `createCodingTools()` installs no powershell tool, and it is not in the list",
    ),
    fenced: excepted("the sandbox confines the command instead of refusing it"),
    directoryFollowed: included("a relative command resolves from the call's cwd"),
    secretGated: excepted(
      "a command string cannot be filtered reliably; the shell is the accepted residual",
    ),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  job_list: {
    readOnly: included("the live job-roster snapshot"),
    bounded: included("a background roster can grow past the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the roster names sessions and jobs, not paths"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  job_output: {
    readOnly: included("a job's output read; `wait` blocks but changes nothing"),
    bounded: included("a retained command output can reach 256 KB"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the job owns the cwd its command started in"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  job_kill: {
    readOnly: excepted("ends a running command's process tree"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("ends a job this session already started; it creates no new effect"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("names a job id, not a path"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  todo_write: {
    readOnly: excepted("writes the session's todo document"),
    bounded: included("the whole list is echoed back in the result"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(WRITES_NOT_FILES),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  present: {
    readOnly: excepted("declares files for the reader"),
    bounded: included("the declaration echoes every presented path"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(WRITES_NOT_FILES),
    fenced: excepted("validates the workspace, and writes no file"),
    directoryFollowed: excepted("validates workspace paths against `env.cwd`; it resolves none"),
    secretGated: excepted("carries paths, never file contents"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  skill: {
    readOnly: included("one SKILL.md body read"),
    bounded: included("a skill body can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the skill roots are fixed; the cwd is only an affinity hint"),
    secretGated: excepted("reads only the host-owned skill roots"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  skill_manage: {
    readOnly: excepted("writes skill files the model then follows"),
    bounded: included("a batch result names every touched skill"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included(
      "writes skill files the model then follows; a model-written instruction file needs the approval path",
    ),
    fenced: excepted(
      "writes only the skill roots, outside the session workspace; the permission gate is its refusal",
    ),
    directoryFollowed: excepted("the skill roots are fixed; the cwd only selects the project root"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  create_worktree: {
    readOnly: excepted("creates a branch and a workspace directory"),
    bounded: excepted("one branch, one commit id, one count and two paths"),
    sanitized: excepted(
      "the success text is a one-line record; the failure diagnostic is sanitized before it reaches the result",
    ),
    mutating: included("creates a branch and a checkout"),
    fenced: excepted("the sandbox confines the git command instead of refusing it"),
    directoryFollowed: excepted(
      "takes no path argument; the destination derives from the workspace root",
    ),
    secretGated: excepted("takes no user path; the derived destination is workspace-internal"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  list_files: {
    readOnly: included("the workspace's path-only listing"),
    bounded: included("a directory listing can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(
      "resolves a relative argument against the effective directory itself",
    ),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  glob_files: {
    readOnly: included("the workspace's path-only glob"),
    bounded: included("a glob can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(
      "resolves a relative argument against the effective directory itself",
    ),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  grep_files: {
    readOnly: included("the workspace's bounded literal search"),
    bounded: included("a search's matches can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(
      "resolves a relative argument against the effective directory itself",
    ),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  lsp: {
    readOnly: included("the four read-only navigation operations"),
    bounded: included("a hover or a location list can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("resolves its own workspace root from `env.cwd`"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  web_fetch: {
    readOnly: included("one HTTP(S) read; it changes no file and starts no local process"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("makes an outbound request but changes no local state"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("takes a URL, not a path"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  terminal_open: {
    readOnly: excepted("spawns a process"),
    bounded: included("its spawn receipt carries the terminal's first output"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("spawns a process"),
    fenced: excepted("the terminal has its own PTY boundary and sandbox spawn policy"),
    directoryFollowed: included("a new terminal starts in the call's effective directory"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: included("it opens a process"),
  },
  terminal_send: {
    readOnly: excepted("writes input to a process"),
    bounded: included("a send viewport can reach the terminal's 256 KB cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("writes input to a process"),
    fenced: excepted("the terminal has its own PTY boundary and sandbox spawn policy"),
    directoryFollowed: excepted("the terminal keeps the cwd it started in"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: included("it controls a running process"),
  },
  terminal_read: {
    readOnly: included("a terminal scrollback page"),
    bounded: included("a scrollback page can reach the terminal's 256 KB cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the terminal keeps the cwd it started in"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted("a read-only terminal tool"),
  },
  terminal_signal: {
    readOnly: excepted("signals a process group"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("signals a process group"),
    fenced: excepted("the terminal has its own PTY boundary and sandbox spawn policy"),
    directoryFollowed: excepted("the terminal keeps the cwd it started in"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: included("it controls a running process"),
  },
  terminal_close: {
    readOnly: excepted("closes a process"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: included("closes a process"),
    fenced: excepted("the terminal has its own PTY boundary and sandbox spawn policy"),
    directoryFollowed: excepted("the terminal keeps the cwd it started in"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: included("it controls a running process"),
  },
  terminal_list: {
    readOnly: included("the caller's terminal sessions"),
    bounded: included(RIDES_THE_BOUNDARY),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the roster names sessions, not paths"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted("a read-only terminal tool"),
  },
  subagent: {
    readOnly: excepted("starts a delegated child session"),
    bounded: excepted("an activation result is the child's id and name, a few words"),
    sanitized: excepted("not wrapped by the boundary; its result is a few words"),
    mutating: excepted("starts a session, not a file or command effect"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: included("a child inherits the call's effective directory"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  subagent_fork: {
    readOnly: excepted("starts a delegated child session"),
    bounded: excepted("an activation result is the child's id and name, a few words"),
    sanitized: excepted("not wrapped by the boundary; its result is a few words"),
    mutating: excepted("starts a session, not a file or command effect"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: included("a child inherits the call's effective directory"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  send_message: {
    readOnly: excepted("delivers input to a running child"),
    bounded: excepted("a delivery receipt is one message id"),
    sanitized: excepted("not wrapped by the boundary; its result is a receipt"),
    mutating: excepted("delivers input; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("names an agent, not a path"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  interrupt_agent: {
    readOnly: excepted("interrupts a running child"),
    bounded: excepted("an interrupt receipt is one status word"),
    sanitized: excepted("not wrapped by the boundary; its result is a receipt"),
    mutating: excepted("interrupts a session; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("names an agent, not a path"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  list_agents: {
    readOnly: included("the delegation tree snapshot"),
    bounded: included("a child catalog grows with every descendant"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("the tree names sessions, not paths"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  wait_agent: {
    readOnly: excepted("blocks until a child settles"),
    bounded: included("a child's closing message can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("waits; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted("names an agent, not a path"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  codemode: {
    readOnly: excepted("runs model-written JavaScript in a sandbox"),
    bounded: excepted("the pi-durable codemode extension owns its script result's shape"),
    sanitized: excepted("not wrapped by the boundary; its nested tool calls carry the wraps"),
    mutating: excepted(
      "its nested calls carry the gate; the extension's own result is script output",
    ),
    fenced: excepted("the bundled QuickJS sandbox is its own fence"),
    directoryFollowed: excepted("a script resolves through the nested calls it makes"),
    secretGated: excepted("its nested file calls carry the secret-path refusal"),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  ask_user_question: {
    readOnly: excepted("parks the run on a reader's answer"),
    bounded: included("the answer set is echoed back in the result"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("parks a wait instead of an effect"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  exit_plan_mode: {
    readOnly: excepted("parks the run on a plan review"),
    bounded: included("the plan text is echoed back in the result"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("parks a wait instead of an effect"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  working_directory: {
    readOnly: excepted("writes the session's working directory"),
    bounded: included("the result echoes the new path"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(WRITES_NOT_FILES),
    fenced: excepted("validates a directory inside the jail; it writes no file"),
    directoryFollowed: excepted("it is the tool that resolves the effective directory"),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  get_goal: {
    readOnly: included("the goal-document read"),
    bounded: excepted("the goal document is a few lines"),
    sanitized: excepted("not wrapped by the boundary; its result is a few lines"),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  create_goal: {
    readOnly: excepted("writes the goal document"),
    bounded: excepted("the goal document is a few lines"),
    sanitized: excepted("not wrapped by the boundary; its result is a few lines"),
    mutating: excepted(WRITES_NOT_FILES),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  update_goal: {
    readOnly: excepted("writes the goal document"),
    bounded: excepted("the goal document is a few lines"),
    sanitized: excepted("not wrapped by the boundary; its result is a few lines"),
    mutating: excepted(WRITES_NOT_FILES),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  schedule_create: {
    readOnly: excepted("writes the da.schedule document"),
    bounded: excepted("its result is one task view"),
    sanitized: excepted("not wrapped by the boundary; its result is one task view"),
    mutating: included(
      "creates a task the host runs without the reader; the permission gate parks an approval under ask",
    ),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  schedule_list: {
    readOnly: included("the schedule-document read"),
    bounded: included("the whole schedule can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  schedule_view: {
    readOnly: included("the schedule-document read"),
    bounded: included("one task carries up to twenty delivery receipts"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  schedule_edit: {
    readOnly: excepted("writes the da.schedule document"),
    bounded: excepted("its result is one task view"),
    sanitized: excepted("not wrapped by the boundary; its result is one task view"),
    mutating: included(
      "pauses, resumes, ends or retimes a task the host fires; the permission gate parks an approval under ask",
    ),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  reload_host: {
    readOnly: excepted("restarts the host process"),
    bounded: included("a failed compile's output can exceed the inline cap"),
    sanitized: included(RIDES_THE_BOUNDARY),
    mutating: excepted("restarts the process; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  "pi.codemode.models.classify": {
    readOnly: excepted("a script-visible model call, not a tool the model chooses"),
    bounded: excepted(CODEMODE_BRIDGE),
    sanitized: excepted(CODEMODE_BRIDGE),
    mutating: excepted("calls a model; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  "pi.codemode.models.generateImages": {
    readOnly: excepted("a script-visible model call, not a tool the model chooses"),
    bounded: excepted(CODEMODE_BRIDGE),
    sanitized: excepted(CODEMODE_BRIDGE),
    mutating: excepted("calls a model; it changes no file"),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
  read_tool_output: {
    readOnly: included("one artifact page; no filesystem path is exposed"),
    bounded: excepted(
      "a page is already a 24 KB window; re-bounding it would replace the envelope the model parses",
    ),
    sanitized: included("a page renders artifact text into the model and the journal"),
    mutating: excepted(READS_ONLY),
    fenced: excepted(NO_FILE_EFFECT),
    directoryFollowed: excepted(NO_PATH),
    secretGated: excepted(NOT_SECRET_SHAPED),
    terminalMutating: excepted(NOT_A_TERMINAL_TOOL),
  },
};

/**
 * Tools no platform installs today. The Pi coding extension installs read/write/edit/bash;
 * `powershell` is a separate factory (`createPowerShellTool`) that nothing in this repo
 * calls. The row keeps the name the command list and the floor already carry, so a host
 * that does supply the tool gets a verdict instead of silence. Every other row must name
 * a tool the installed surface contains.
 */
export const PLATFORM_ONLY_TOOLS: ReadonlySet<string> = new Set(["powershell"]);

/** The tools a family includes, as a set the factory derives its lists from. */
export function classifiedAs(family: ToolFamily): ReadonlySet<string> {
  const names = new Set<string>();
  for (const [name, verdicts] of Object.entries(TOOL_CLASSIFICATIONS)) {
    if ("include" in verdicts[family]) names.add(name);
  }
  return names;
}

/** The tools named in the installed set that have no classification row. */
export function unclassified(installed: Iterable<string>): string[] {
  return [...new Set(installed)].filter((name) => TOOL_CLASSIFICATIONS[name] === undefined).sort();
}
