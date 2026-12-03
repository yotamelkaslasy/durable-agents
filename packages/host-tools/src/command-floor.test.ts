import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolPark,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import { isToolPark } from "./tool-park.js";
import {
  COMMAND_FLOOR_CLASSES,
  COMMAND_FLOOR_CODE,
  COMMAND_TOOL_NAMES,
  floorRefusal,
  withCommandFloor,
  type CommandFloorClass,
} from "./command-floor.js";

/** The model-visible text of one result. */
function textOf(result: ToolExecutionResult | ToolPark): string {
  assert.ok(!isToolPark(result), "command floor fixture completes without parking");
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

/** A shell registration whose body records the calls that reached it. */
function bashTool(calls: string[]): ToolRegistration {
  return {
    name: "bash",
    description: "Run a command.",
    parameters: Type.Object({ command: Type.String() }),
    async execute(args: { readonly command: string }) {
      calls.push(args.command);
      return { output: [{ type: "text", text: "ran" }] };
    },
  } as unknown as ToolRegistration;
}

/** The shell tool's own `execute` signature is all the wrapper reads. */
const API = {
  conversationId: 7,
  callId: "call-1",
  snapshot: async () => undefined,
} as unknown as ToolExecutionApi;

const CONTEXT = {} as never;

/** The class one command earns, or undefined when the floor allows it. */
function classOf(command: string, toolName = "bash"): CommandFloorClass | undefined {
  return floorRefusal(toolName, { command })?.class;
}

test("every hardline class is refused", () => {
  const cases: readonly (readonly [CommandFloorClass, readonly string[]])[] = [
    [
      "recursive-delete-root",
      [
        "rm -rf /",
        "rm -rf //",
        "rm -rf /.",
        "rm -rf /../..",
        "rm -rf /*",
        "rm -rf $HOME",
        "rm -rf ${HOME}/",
        "rm -rf ~",
        "rm -rf ~/*",
        "rm -r -f /",
        "rm --recursive --force /",
        "rm -rf .",
        "rm -rf ./",
        "rm -rf ..",
        "rm -rf *",
        "rm -rf ./*",
        "rm -rf .git",
        "rm -rf ./repo/.git",
      ],
    ],
    [
      "format-filesystem",
      ["mkfs /dev/sdb1", "mkfs.ext4 /dev/sdb1", "sudo mkfs.xfs -f /dev/nvme0n1"],
    ],
    [
      "raw-device-write",
      [
        "dd if=/dev/zero of=/dev/sda",
        "dd of=/dev/nvme0n1 if=image.img bs=4M",
        "cat backup.img > /dev/sdb",
        "echo x >> /dev/mmcblk0",
      ],
    ],
    ["fork-bomb", [":(){ :|:& };:", "bomb(){ bomb|bomb& };bomb"]],
    [
      "system-power",
      [
        "shutdown -h now",
        "sudo reboot",
        "poweroff",
        "halt",
        "systemctl reboot",
        "init 0",
        "telinit 6",
      ],
    ],
  ];
  // The table above is the closed set: every class has at least one command.
  assert.deepEqual(
    cases.map(([name]) => name),
    [...COMMAND_FLOOR_CLASSES],
  );
  for (const [expected, commands] of cases) {
    for (const command of commands) {
      assert.equal(classOf(command), expected, command);
    }
  }
});

test("an ordinary recursive delete and ordinary prose are allowed", () => {
  for (const command of [
    "rm -rf ./dist",
    "rm -rf dist",
    "rm -rf node_modules packages/host-tools/dist",
    "rm -rf /tmp/da-build",
    "rm -f ./package-lock.json",
    'git commit -m "rm -rf /"',
    "echo reboot",
    "printf 'shutdown -h now\\n' > notes.txt",
    "grep -rn 'mkfs' docs/",
    "ls -la /",
    "npm test && git status --short",
    "cat file > /dev/null",
    "dd if=file.img of=out.img",
  ]) {
    assert.equal(classOf(command), undefined, command);
  }
});

test("a compound command containing a class is refused", () => {
  for (const command of [
    "cd /tmp && rm -rf /",
    "echo ok; rm -rf ~",
    "true | rm -rf .",
    "npm run build && sudo reboot",
  ]) {
    assert.notEqual(classOf(command), undefined, command);
  }
});

test("a shell payload, an eval and a command substitution are scanned as commands", () => {
  for (const command of [
    "bash -c 'rm -rf /'",
    'sh -lc "mkfs.ext4 /dev/sdb1"',
    "eval rm -rf /",
    "echo $(rm -rf /)",
    "echo `rm -rf ~`",
  ]) {
    assert.notEqual(classOf(command), undefined, command);
  }
  // A payload that holds no class is allowed.
  assert.equal(classOf("bash -c 'npm test'"), undefined);
});

test("both shell tools are read; every other tool is not", () => {
  assert.deepEqual([...COMMAND_TOOL_NAMES], ["bash", "powershell"]);
  assert.equal(classOf("rm -rf /", "powershell"), "recursive-delete-root");
  for (const toolName of ["write", "edit", "read", "terminal_send", "codemode"]) {
    assert.equal(floorRefusal(toolName, { command: "rm -rf /" }), undefined, toolName);
  }
  // A call with no command argument is not a shell call.
  assert.equal(floorRefusal("bash", {}), undefined);
  assert.equal(floorRefusal("bash", { command: "   " }), undefined);
  assert.equal(floorRefusal("bash", undefined), undefined);
});

test("the refusal is a typed result that never runs the command", async () => {
  const calls: string[] = [];
  const gated = withCommandFloor(bashTool(calls));
  const result = await gated.execute({ command: "rm -rf /" } as never, API, CONTEXT);
  assert.equal(result.isError, true);
  const details = result.details as {
    code?: string;
    class?: string;
    error?: string;
    toolName?: string;
  };
  assert.equal(details.code, COMMAND_FLOOR_CODE);
  assert.equal(details.class, "recursive-delete-root");
  assert.equal(details.toolName, "bash");
  // The message names the class and the corrective command.
  assert.match(textOf(result), /recursive-delete-root/);
  assert.match(textOf(result), /rm -rf \.\/dist/);
  assert.deepEqual(calls, []);
});

test("an allowed command reaches the tool unchanged", async () => {
  const calls: string[] = [];
  const gated = withCommandFloor(bashTool(calls));
  const result = await gated.execute({ command: "rm -rf ./dist" } as never, API, CONTEXT);
  assert.equal(result.isError, undefined);
  assert.equal(textOf(result), "ran");
  assert.deepEqual(calls, ["rm -rf ./dist"]);
});

test("a tool the floor does not own comes back untouched", () => {
  const write = {
    name: "write",
    description: "Write a file.",
    parameters: Type.Object({ path: Type.String() }),
    async execute() {
      return { output: [{ type: "text", text: "written" }] };
    },
  } as unknown as ToolRegistration;
  assert.equal(withCommandFloor(write), write);
});
