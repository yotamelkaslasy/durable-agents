import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  architectureOwnerKinds,
  CensusInputError,
  collectCensus,
  formatCensus,
  parseCensusArgs,
  readCensusChurn,
} from "./census.ts";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "da-census-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const member = (path: string, name: string, source = path === "apps/web" ? "app" : "src") => {
    write(`${path}/package.json`, JSON.stringify({ name, version: "1.0.0", private: true }));
    mkdirSync(join(root, path, source), { recursive: true });
  };
  write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n  - "apps/*"\n');
  member("packages/a", "@test/a");
  member("packages/b", "@test/b");
  member("apps/backend", "@test/backend");
  member("apps/web", "@test/web");
  write(
    "docs/architecture.md",
    `# Architecture\n\n## Where new behavior goes\n\n| Kind | Owner now | Rule |\n| --- | --- | --- |\n| Z kind | \`@test/a\` and \`packages/b\` | @test/backend |\n| A kind | \`packages/a\` | @test/web |\n\n## Other\n| no | @test/backend | other |\n`,
  );
  t.after(() => {
    assert.equal(root, resolve(root));
    assert.equal(dirname(root), resolve(tmpdir()));
    assert.ok(basename(root).startsWith("da-census-"));
    rmSync(root, { recursive: true, force: true });
  });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return { root, write, member, git };
}
function failure(run: () => unknown, details: { path?: string; field?: string }) {
  assert.throws(run, (cause) => {
    assert.ok(cause instanceof CensusInputError);
    assert.equal(cause.code, "CENSUS_INPUT_FAILED");
    if (details.path) assert.equal(cause.path, details.path);
    if (details.field) assert.equal(cause.field, details.field);
    return true;
  });
}

test("only the approved optional churn flag is accepted before any filesystem work", () => {
  assert.deepEqual(parseCensusArgs([]), { churn: false });
  assert.deepEqual(parseCensusArgs(["--churn"]), { churn: true });
  for (const argv of [
    ["--check"],
    ["--strict"],
    ["--out", "report.json"],
    ["--churn", "--churn"],
    ["positional"],
  ])
    failure(() => parseCensusArgs(argv), { field: "argv" });
});

test("all four sections print for empty sources, explicit app/src roots, and absent READMEs", (t) => {
  const f = fixture(t);
  const result = collectCensus(f.root);
  assert.deepEqual(
    result.roots.map((row) => [row.path, row.sourceRoot, row.sourceFiles]),
    [
      ["apps/backend", "apps/backend/src", 0],
      ["apps/web", "apps/web/app", 0],
      ["packages/a", "packages/a/src", 0],
      ["packages/b", "packages/b/src", 0],
    ],
  );
  assert.deepEqual(result.roots.find((row) => row.path === "packages/a")?.architectureKinds, [
    "A kind",
    "Z kind",
  ]);
  assert.deepEqual(result.roots.find((row) => row.path === "apps/backend")?.architectureKinds, []);
  assert.deepEqual(result.references, []);
  assert.deepEqual(result.identical, []);
  assert.equal(result.churn, null);
  assert.ok(result.readmes.every((row) => row.readme === "absent" && row.notMentioned === 0));
  const printed = formatCensus(result);
  const headings = [...printed.matchAll(/^[1-4]\. .+$/gm)].map((match) => match[0]);
  assert.deepEqual(headings, [
    "1. Roots and literal architecture references",
    "2. Direct cross-root references",
    "3. Duplicate candidates",
    "4. README mentions",
  ]);
  assert.match(printed, /no literal owner-cell reference/);
  assert.match(printed, /README absent/);
  assert.ok(!printed.includes(f.root));
  assert.equal(printed, formatCensus(collectCensus(f.root)));
});

test("architecture uses Owner now only, exact token boundaries, all kinds, and the owning section", () => {
  const roots = [
    { name: "@test/a", path: "packages/a" },
    { name: "@test/a-extra", path: "packages/a-extra" },
  ];
  const source = `## Intro\n| wrong | @test/a | no |\n## Where new behavior goes\n| Kind | Owner now | Rule |\n| --- | --- | --- |\n| Z | \`@test/a-extra\` | @test/a |\n| A | \`packages/a\` and \`@test/a\` | other |\n| Pipe | \`x|y\` and \`packages/a\` | escaped \\| pipe |\n| Prefix | \`@test/ab\` \`packages/a-extra/src\` | - |\n## Next\n| no | @test/a | - |`;
  const found = architectureOwnerKinds(source, roots);
  assert.deepEqual(found.get("packages/a"), ["A", "Pipe"]);
  assert.deepEqual(found.get("packages/a-extra"), ["Z"]);
  failure(() => architectureOwnerKinds("# no owner section", roots), {
    path: "docs/architecture.md",
    field: "architecture",
  });
  failure(() => architectureOwnerKinds("## Where new behavior goes\ntext", roots), {
    field: "architecture",
  });
});

test("path ordering is Unicode code-point order, not locale or UTF-16 surrogate order", (t) => {
  const f = fixture(t);
  for (const name of ["\u{10000}", "\uE000", "é", "_", "A"])
    f.write(`packages/a/src/${name}.ts`, "export {};");
  assert.deepEqual(
    collectCensus(f.root).readmes.find((row) => row.root === "packages/a")?.examples,
    ["A", "_", "é", "\uE000", "\u{10000}"].map((name) => `packages/a/src/${name}.ts`),
  );
});

test("scan includes TS/TSX only, excludes tests/declarations/symlink files and subtrees", (t) => {
  const f = fixture(t);
  for (const file of ["A.ts", "z.tsx", "_x.ts", "a.test.ts", "b.test.tsx", "c.d.ts", "other.js"])
    f.write(`packages/a/src/${file}`, "export {};\n");
  f.write("outside/hidden.ts", "import '@test/b';");
  symlinkSync(join(f.root, "outside"), join(f.root, "packages/a/src/linked"), "dir");
  symlinkSync(join(f.root, "outside/hidden.ts"), join(f.root, "packages/a/src/symlink.ts"));
  const result = collectCensus(f.root);
  assert.equal(result.roots.find((row) => row.path === "packages/a")?.sourceFiles, 3);
  assert.deepEqual(result.readmes.find((row) => row.root === "packages/a")?.examples, [
    "packages/a/src/A.ts",
    "packages/a/src/_x.ts",
    "packages/a/src/z.tsx",
  ]);
  assert.deepEqual(result.references, []);
});

test("unknown app layouts and missing or symlinked required source roots fail loudly", (t) => {
  const a = fixture(t);
  a.member("apps/unknown", "@test/unknown");
  failure(() => collectCensus(a.root), { path: "apps/unknown", field: "sourceRoot" });
  const b = fixture(t);
  assert.equal(resolve(b.root, "packages/a/src"), join(b.root, "packages/a/src"));
  rmSync(join(b.root, "packages/a/src"), { recursive: true });
  failure(() => collectCensus(b.root), { path: "packages/a/src", field: "sourceRoot" });
  const c = fixture(t);
  c.member("packages/linked", "@test/linked", "actual");
  symlinkSync(join(c.root, "packages/linked/actual"), join(c.root, "packages/linked/src"), "dir");
  failure(() => collectCensus(c.root), { path: "packages/linked/src", field: "sourceRoot" });
});

test("malformed manifests, member names, architecture input, and source syntax are typed failures", (t) => {
  const a = fixture(t);
  a.write("packages/a/package.json", "{broken");
  failure(() => collectCensus(a.root), { field: "manifest" });
  const b = fixture(t);
  b.write("packages/b/package.json", JSON.stringify({ name: "@test/a" }));
  failure(() => collectCensus(b.root), { path: "packages/b/package.json", field: "name" });
  const c = fixture(t);
  c.write("docs/architecture.md", "# no section");
  failure(() => collectCensus(c.root), { path: "docs/architecture.md" });
  const d = fixture(t);
  d.write("packages/a/src/bad.ts", "export const = ;");
  failure(() => collectCensus(d.root), { path: "packages/a/src/bad.ts", field: "source" });
  const e = fixture(t);
  e.write("pnpm-workspace.yaml", "packages: [invalid]\n");
  failure(() => collectCensus(e.root), { field: "manifest" });
  const missing = fixture(t);
  const target = join(missing.root, "docs/architecture.md");
  assert.equal(resolve(target), target);
  rmSync(target);
  failure(() => collectCensus(missing.root), { path: "docs/architecture.md" });
});

test("all static import/reexport forms map only declared names and lexical relative containment", (t) => {
  const f = fixture(t);
  f.write(
    "packages/a/src/all.ts",
    `
import Default from '@test/b';
import type { Type } from '@test/b/types';
import * as namespace from '@test/b';
import { value } from '@test/b';
import '@test/b/side-effect';
export { value } from '@test/b';
export type { Type } from '@test/b/types';
export * from '@test/b';
export * as ns from '@test/b';
import { other } from '../../b/src/not-a-real-file';
import { local } from './local';
import { self } from '@test/a/subpath';
import alias from '~/features';
import external from 'external';
import prefix from '@test/b-extra';
import outside from '../../../outside/no-root';
`,
  );
  f.write("apps/backend/src/use.ts", "import '@test/b'; import '@test/b';");
  f.write(
    "apps/web/app/use.tsx",
    "export * from '../../../packages/b/src/index'; export const view = <p/>;",
  );
  const result = collectCensus(f.root);
  const mapped = result.references.filter((row) => row.fromRoot === "packages/a");
  assert.equal(mapped.length, 10);
  assert.equal(mapped.filter((row) => row.kind === "import").length, 6);
  assert.equal(mapped.filter((row) => row.kind === "reexport").length, 4);
  assert.ok(mapped.every((row) => row.targetRoot === "packages/b"));
  assert.equal(mapped.find((row) => row.specifier.startsWith("../"))?.mapping, "relative-lexical");
  assert.ok(
    mapped
      .filter((row) => !row.specifier.startsWith("../"))
      .every((row) => row.mapping === "manifest-name"),
  );
  assert.equal(result.consumers.find((row) => row.root === "packages/b")?.count, 3);
  assert.equal(result.consumers.find((row) => row.root === "packages/a")?.count, 0);
  assert.deepEqual(
    result.unmapped.map((row) => row.specifier),
    ["../../../outside/no-root", "@test/b-extra", "external", "~/features"],
  );
  assert.equal(result.references.length, 13);
});

test("unmapped literals aggregate counts; dynamic/import-type/require forms stay per importer and never resolve", (t) => {
  const f = fixture(t);
  f.write(
    "packages/a/src/a.ts",
    `import 'external'; import 'external';
const a = import('@test/b'); const b = import(path); const c = require('@test/b');
type X = import('@test/b').X;
import equal = require('@test/b');
import internal = Namespace.Member;
`,
  );
  f.write(
    "packages/a/src/b.ts",
    "import 'external'; const c = require(dynamic); export const lazy = () => import('@test/b');",
  );
  const result = collectCensus(f.root);
  assert.deepEqual(result.references, []);
  assert.deepEqual(result.unmapped, [{ specifier: "external", count: 3 }]);
  assert.deepEqual(
    result.otherForms.map((row) => [row.fromFile.split("/").at(-1), row.form, row.count]),
    [
      ["a.ts", "dynamic-import", 2],
      ["a.ts", "import-equals", 1],
      ["a.ts", "import-type", 1],
      ["a.ts", "require", 2],
      ["b.ts", "dynamic-import", 1],
      ["b.ts", "require", 1],
    ],
  );
});

test("duplicate candidates hash parameters/body tokens, preserving identifiers, literals and operators", (t) => {
  const f = fixture(t);
  f.write(
    "packages/a/src/a.ts",
    `export function same(value: number) { return value + 1; }
function varied(value: number) { return value + 1; }
const ignoredArrow = (value: number) => value;
class Box { same(value: number) { return value + 1; } }
function parent(){ function nested(){ return 1; } return nested(); }
export function regex(value = /a[/*]b/){ return \`x\${value}y\`; }
export function parameters(value: number){ return 1; }
`,
  );
  f.write(
    "packages/b/src/b.ts",
    `function same ( /*leading*/ value : number /*trailing*/ ) /*comment*/ {
 // comment
 return value + 1 ; }
function varied(value: number) { return value - 1; }
const ignoredArrow = (value: number) => value;
function nested(){ return 1; }
function regex(value = /a[/*]b/){ return \`x\${value}y\`; }
function parameters(other: number){ return 1; }
`,
  );
  f.write("apps/backend/src/c.ts", "function same(value: number) { return value + 2; }");
  const result = collectCensus(f.root);
  assert.deepEqual(
    result.identical.map((group) => group.name),
    ["regex", "same"],
  );
  assert.deepEqual(
    result.differing.map((group) => group.name),
    ["same", "parameters", "varied"],
  );
  assert.ok(
    !result.identical.some((group) => group.name === "nested" || group.name === "ignoredArrow"),
  );
  assert.equal(result.identical.find((group) => group.name === "same")?.functions.length, 2);
  assert.equal(result.differing.find((group) => group.name === "same")?.functions.length, 3);
});

test("named top-level overload/ambient/default declarations are included, anonymous and nested declarations are not", (t) => {
  const f = fixture(t);
  for (const root of ["packages/a", "packages/b"])
    f.write(
      `${root}/src/declarations.ts`,
      [
        "export declare function ambient(value: number): number;",
        "export function overloaded(value: number): number;",
        "export function overloaded(value: any) { return value; }",
        "export default function named() { return 1; }",
        "const anonymous = function () { return 1; };",
        "namespace Inside { export function nested() { return 1; } }",
      ].join("\n"),
    );
  const result = collectCensus(f.root);
  assert.deepEqual(
    result.identical.map((group) => group.name),
    ["ambient", "named", "overloaded", "overloaded"],
  );
  assert.deepEqual(
    result.differing.map((group) => group.name),
    ["overloaded"],
  );
});

test("Oxc ranges and scanner preserve regex/template/JSX tokens while ignoring only trivia", (t) => {
  const f = fixture(t);
  f.write(
    "packages/a/src/tokens.tsx",
    [
      "// Unicode before ranges: é😀",
      "export function regex(value = /a[/*]b/) { return value; }",
      "export function template(value = 1) { return `x${`y${value + 1}`}z`; }",
      "export function quoted() { return 'same'; }",
      'export function jsx(value: string) { return <p title="hi"> hello {value} </p>; }',
      "export function empty<T extends () => number>() { return 1; }",
      "export function comma(value: number,) { return value; }",
    ].join("\n"),
  );
  f.write(
    "packages/b/src/tokens.tsx",
    [
      "function regex ( value /*param*/ = /a[/*]b/ ) { /*body*/ return value ; }",
      "function template(value=1){return `x${ /*expression trivia*/ `y${ value+1 }` }z` ;}",
      'function quoted() { return "same"; }',
      'function jsx (value:string) { return <p  title = "hi" > hello { value } </p> ; }',
      "function empty<T extends (value: number) => number>() { return 1; }",
      "function comma(value: number) { return value; }",
    ].join("\n"),
  );
  f.write(
    "apps/backend/src/tokens.tsx",
    [
      "function regex(value = /a[/*]c/) { return value; }",
      "function template(value = 1) { return `changed${`y${value + 1}`}z`; }",
      'function jsx(value: string) { return <p title="hi">hello {value}</p>; }',
    ].join("\n"),
  );
  f.write(
    "apps/web/app/tokens.tsx",
    "function template(value = 1) { return `x${`y${value - 1}`}z`; }",
  );
  const result = collectCensus(f.root);
  assert.deepEqual(result.identical.map((group) => group.name).sort(), [
    "empty",
    "jsx",
    "regex",
    "template",
  ]);
  assert.deepEqual(result.differing.map((group) => group.name).sort(), [
    "comma",
    "jsx",
    "quoted",
    "regex",
    "template",
  ]);
  for (const identical of result.identical) assert.equal(identical.functions.length, 2);
  const templates = result.differing.find((group) => group.name === "template")!;
  assert.equal(new Set(templates.functions.map((fn) => fn.hash)).size, 3);
});

test("README cache destinations and exact backtick paths apply only to descendants", (t) => {
  const f = fixture(t);
  for (const path of [
    "link.ts",
    "reference.ts",
    "repo.ts",
    "relative.ts",
    "prose.ts",
    "code.ts",
    "sub/nested.ts",
    "sibling.ts",
  ])
    f.write(`packages/a/src/${path}`, "export {};\n");
  f.write(
    "packages/a/README.md",
    `[link](src/link.ts#L12)\n[reference][ref]\n[ref]: src/reference.ts#heading\n\`packages/a/src/repo.ts\` \`src/relative.ts\`\nprose.ts\n\`src/\`\n<!-- \`src/prose.ts\` -->\n\`\`\`ts\n\`src/code.ts\`\n\`\`\`\n`,
  );
  f.write("packages/a/src/sub/README.md", "`nested.ts` [sibling](../sibling.ts)\n");
  const result = collectCensus(f.root);
  const row = result.readmes.find((row) => row.root === "packages/a")!;
  assert.equal(row.files, 8);
  assert.equal(row.notMentioned, 3);
  assert.deepEqual(row.examples, [
    "packages/a/src/code.ts",
    "packages/a/src/prose.ts",
    "packages/a/src/sibling.ts",
  ]);
  assert.deepEqual(row.applicable, ["packages/a/README.md", "packages/a/src/sub/README.md"]);
});

test("README encoded paths and images count, same-basename prose and unrelated READMEs do not", (t) => {
  const f = fixture(t);
  f.write("packages/a/src/a space.ts", "export {};");
  f.write("packages/a/src/only.ts", "export {};");
  f.write(
    "packages/a/README.md",
    "![source](src/a%20space.ts#L1)\nonly.ts\n[external](https://example.test/src/only.ts)\n",
  );
  f.write("packages/a/other/README.md", "`../src/only.ts`\n");
  assert.deepEqual(
    collectCensus(f.root).readmes.find((row) => row.root === "packages/a")?.examples,
    ["packages/a/src/only.ts"],
  );
});

test("README absence is explicit, not-mentioned counts are complete, examples cap at twenty", (t) => {
  const f = fixture(t);
  for (let i = 29; i >= 0; i--)
    f.write(`packages/b/src/file-${String(i).padStart(2, "0")}.ts`, "export {};");
  const row = collectCensus(f.root).readmes.find((row) => row.root === "packages/b")!;
  assert.equal(row.readme, "absent");
  assert.equal(row.notMentioned, 30);
  assert.equal(row.examples.length, 20);
  assert.equal(row.examples[0], "packages/b/src/file-00.ts");
  assert.equal(row.examples[19], "packages/b/src/file-19.ts");
});

test("churn counts distinct commit ids per currently scanned source, binary files, and special paths", () => {
  const a = "a".repeat(40),
    b = "b".repeat(40);
  const calls: string[][] = [];
  const history = `\x1e${a}\0\0\n1\t0\tpackages/a/src/a.ts\0\n1\t0\tpackages/a/src/a.ts\0\n-\t-\tpackages/a/src/tab\tname.ts\0\x1e${b}\0\0\n2\t1\tpackages/a/src/a.ts\0\n0\t3\tdeleted.ts\0`;
  const result = readCensusChurn(
    "unused",
    ["packages/a/src/a.ts", "packages/a/src/zero.ts", "packages/a/src/tab\tname.ts"],
    (args) => {
      calls.push([...args]);
      return args[0] === "rev-parse" ? "false\n" : history;
    },
  );
  assert.deepEqual(result, {
    status: "available",
    files: [
      { file: "packages/a/src/a.ts", commits: 2 },
      { file: "packages/a/src/tab\tname.ts", commits: 1 },
      { file: "packages/a/src/zero.ts", commits: 0 },
    ],
  });
  assert.ok(calls[1]!.includes("--since=180.days"));
  assert.ok(calls[1]!.includes("--no-merges"));
  assert.ok(calls[1]!.includes("--no-renames"));
  assert.ok(calls[1]!.includes("--numstat"));
});

test("missing, shallow and malformed history are explicitly unavailable, never invented zeros", () => {
  assert.deepEqual(
    readCensusChurn("unused", [], () => "true\n"),
    { status: "unavailable", reason: "shallow repository history" },
  );
  const absent = readCensusChurn("unused", [], () => {
    throw new Error("no git history");
  });
  assert.equal(absent.status, "unavailable");
  assert.match(absent.status === "unavailable" ? absent.reason : "", /no git history/);
  const malformed = readCensusChurn("unused", [], (args) =>
    args[0] === "rev-parse" ? "false" : "bad history",
  );
  assert.equal(malformed.status, "unavailable");
});

test("real git churn ignores deleted paths and follows no rename history", (t) => {
  const f = fixture(t);
  f.git("init", "-q");
  f.git("config", "user.name", "Census Test");
  f.git("config", "user.email", "census@example.invalid");
  f.write("packages/a/src/current.ts", "export const first = 1;\n");
  f.git("add", ".");
  f.git("commit", "-qm", "initial");
  f.write("packages/a/src/current.ts", "export const first = 2;\n");
  f.git("add", ".");
  f.git("commit", "-qm", "second");
  const result = collectCensus(f.root, { churn: true });
  assert.equal(result.churn?.status, "available");
  if (result.churn?.status === "available")
    assert.deepEqual(result.churn.files, [{ file: "packages/a/src/current.ts", commits: 2 }]);
  assert.match(formatCensus(result), /180 days/);
});

function snapshot(root: string): string {
  const entries: string[] = [];
  const visit = (path: string) => {
    for (const name of readdirSync(join(root, path)).sort()) {
      const file = join(path, name),
        stat = lstatSync(join(root, file));
      if (stat.isDirectory()) visit(file);
      else if (stat.isFile())
        entries.push(
          `${file}\0${createHash("sha256")
            .update(readFileSync(join(root, file)))
            .digest("hex")}`,
        );
    }
  };
  visit("");
  return entries.join("\n");
}

test("collect/format is read-only and imports have no CLI output or source mutations", (t) => {
  const f = fixture(t);
  f.write("packages/a/src/a.ts", "import '@test/b'; export function fact() { return 1; }\n");
  const before = snapshot(f.root);
  const first = formatCensus(collectCensus(f.root));
  const second = formatCensus(collectCensus(f.root));
  assert.equal(first, second);
  assert.equal(snapshot(f.root), before);
  const script = fileURLToPath(new URL("./census.ts", import.meta.url));
  const cli = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });
  assert.equal(cli.status, 1);
  assert.equal(cli.stdout, "");
  assert.match(cli.stderr, /CENSUS_INPUT_FAILED/);
  assert.match(cli.stderr, /argv/);
});
