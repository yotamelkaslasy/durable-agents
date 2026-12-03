import assert from "node:assert/strict";
import { test } from "node:test";
import { shellReadPaths } from "./shell-read.js";

test("a single-file read names the file in every shape the shell actually uses", () => {
  assert.deepEqual(shellReadPaths("cat src/a.ts"), ["src/a.ts"]);
  assert.deepEqual(shellReadPaths("nl packages/x/src/index.ts"), ["packages/x/src/index.ts"]);
  assert.deepEqual(shellReadPaths("wc -l docs/roadmap.md"), ["docs/roadmap.md"]);
  assert.deepEqual(shellReadPaths("head -n 40 src/main.ts"), ["src/main.ts"]);
  assert.deepEqual(shellReadPaths("head -40 src/main.ts"), ["src/main.ts"]);
  assert.deepEqual(shellReadPaths("tail -c 200 src/main.ts"), ["src/main.ts"]);
  assert.deepEqual(shellReadPaths("tail --lines=5 src/main.ts"), ["src/main.ts"]);
  assert.deepEqual(shellReadPaths("sed -n '1,80p' src/main.ts"), ["src/main.ts"]);
  assert.deepEqual(shellReadPaths("sed -n 120,180p src/main.ts"), ["src/main.ts"]);
});

test("a quoted path is one word, and several files are all read", () => {
  assert.deepEqual(shellReadPaths("cat 'a file with spaces.ts'"), ["a file with spaces.ts"]);
  assert.deepEqual(shellReadPaths('cat "src/a.ts" src/b.ts'), ["src/a.ts", "src/b.ts"]);
});

test("one leading cd prefixes the operands, because that is how a session reads outside its own directory", () => {
  assert.deepEqual(shellReadPaths("cd packages/host-session && sed -n '1,40p' src/provider.ts"), [
    "packages/host-session/src/provider.ts",
  ]);
  assert.deepEqual(shellReadPaths('cd "/abs/dir" && cat a.ts'), ["/abs/dir/a.ts"]);
  assert.deepEqual(shellReadPaths("cd .. && head -n 5 notes.md"), ["../notes.md"]);
  // An absolute operand is already the file, whatever the command changed to.
  assert.deepEqual(shellReadPaths("cd packages/x && cat /etc/hosts"), ["/etc/hosts"]);
  assert.deepEqual(shellReadPaths("cd packages/x && wc -l a.ts b.ts"), [
    "packages/x/a.ts",
    "packages/x/b.ts",
  ]);
});

test("a cd the parser cannot trust names no file", () => {
  for (const command of [
    "cd && cat a.ts",
    "cd - && cat a.ts",
    "cd ~/src && cat a.ts",
    "cd $HOME && cat a.ts",
    "cd src/* && cat a.ts",
    "cd x y && cat a.ts",
    "cd x && cd y && cat a.ts",
    "cd x && cat a.ts | head -1",
  ]) {
    assert.deepEqual(shellReadPaths(command), [], command);
  }
});

test("a command list of simple reads names every file it read", () => {
  // The shape a reader actually types: several slices with a banner between them.
  assert.deepEqual(shellReadPaths("sed -n 1,80p src/a.ts; echo ====; sed -n 1,80p src/b.ts"), [
    "src/a.ts",
    "src/b.ts",
  ]);
  assert.deepEqual(shellReadPaths("cat a.ts && cat b.ts"), ["a.ts", "b.ts"]);
  assert.deepEqual(shellReadPaths('cat "a file.ts"; echo ----; nl b.ts'), ["a file.ts", "b.ts"]);
  // A `cd` segment applies to the reads after it, which is what the shell does.
  assert.deepEqual(shellReadPaths("cd packages/x && sed -n '1,20p' a.ts; sed -n '21,40p' b.ts"), [
    "packages/x/a.ts",
    "packages/x/b.ts",
  ]);
  // An empty segment (a trailing `;`) is not a command.
  assert.deepEqual(shellReadPaths("cat a.ts;"), ["a.ts"]);
});

test("one segment outside the read shape refuses the whole list", () => {
  for (const command of [
    "cat a.ts; cat b.ts | head -5",
    "cat a.ts && true",
    "cat a.ts; printf x",
    "cat a.ts & cat b.ts",
    "cat a.ts; echo x > y",
    "cat a.ts; cat b.ts; rm a.ts",
    "echo start; cat a.ts; cat b.ts > out",
  ]) {
    assert.deepEqual(shellReadPaths(command), [], command);
  }
});

test("anything that is more than one simple read names no file", () => {
  // A pipeline reads what the last command sees, not the file the first one opened.
  for (const command of [
    "sed -n '1,20p' src/a.ts | head -5",
    "cat src/a.ts | grep needle",
    "cat src/a.ts > /tmp/copy.ts",
    "cat src/a.ts; rm src/a.ts",
    "cat $(git ls-files)",
    "cat `echo a.ts`",
    "cat src/*.ts",
    "head -n 5 src/[ab].ts",
    "cat a.ts && rm a.ts",
  ]) {
    assert.deepEqual(shellReadPaths(command), [], command);
  }
});

test("a command that reads no file, or only a stream, names none", () => {
  for (const command of [
    "",
    "git status --short",
    "grep -rn 'needle' src",
    "cat -",
    "cat | wc -l",
    "sed 's/a/b/' src/a.ts",
    "sed -n '1,20d' src/a.ts",
    "head src/main.ts -n 5",
    "ls -la packages",
    "echo hello > note.md",
  ]) {
    assert.deepEqual(shellReadPaths(command), [], command);
  }
});
