import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseSkillFrontmatter,
  type ParsedSkillFrontmatter,
  type SkillFrontmatterResult,
} from "./frontmatter.js";

function file(frontmatter: string, body = "Body"): string {
  return "---\n" + frontmatter + "---\n" + body;
}

function parsed(raw: string): ParsedSkillFrontmatter {
  const result: SkillFrontmatterResult = parseSkillFrontmatter(raw);
  if (!result.ok) throw new Error("expected valid frontmatter, got: " + result.reason);
  return result.value;
}

function rejected(raw: string): string {
  const result: SkillFrontmatterResult = parseSkillFrontmatter(raw);
  if (result.ok) throw new Error("expected invalid frontmatter");
  return result.reason;
}

test("parses a plain block, defaults both invocation controls, trims the body", () => {
  const value = parsed("---\nname: alpha\ndescription: Plain description\n---\n\n  Body line  \n");
  assert.equal(value.name, "alpha");
  assert.equal(value.description, "Plain description");
  assert.deepEqual(value.invocation, { modelInvocable: true, userInvocable: true });
  assert.equal(value.content, "Body line");
});

test("accepts quoted, literal-block and folded-block descriptions", () => {
  const quoted = parsed(file('name: quoted\ndescription: "Use: when a: b"\n'));
  assert.equal(quoted.description, "Use: when a: b");

  const literal = parsed(file("name: literal\ndescription: |\n  first line\n  second line\n"));
  assert.ok(literal.description.includes("first line"));
  assert.ok(literal.description.includes("second line"));

  const folded = parsed(file("name: folded\ndescription: >\n  one\n  two\n"));
  assert.ok(folded.description.includes("one"));
  assert.ok(folded.description.includes("two"));
});

test("supports CRLF and a delimiter-looking line inside a block scalar", () => {
  const crlf = "---\r\nname: crlf\r\ndescription: Windows\r\n---\r\nBody\r\n";
  const value = parsed(crlf);
  assert.equal(value.name, "crlf");
  assert.equal(value.content, "Body");

  const fenced = parsed(file("name: fence\ndescription: |\n  before\n  ---\n  after\n"));
  assert.equal(fenced.name, "fence");
  assert.ok(fenced.description.includes("---"));
});

test("closing delimiter can be the last line with an empty body", () => {
  const value = parsed("---\nname: tail\ndescription: No body\n---");
  assert.equal(value.name, "tail");
  assert.equal(value.content, "");
});

test("rejects missing frontmatter and a malformed opening line", () => {
  assert.equal(rejected("no frontmatter here\n"), "missing YAML frontmatter");
  assert.equal(rejected("--- \nname: x\n---\n"), "missing YAML frontmatter");
  assert.equal(rejected("---\nname: x\n"), "missing YAML frontmatter");
  assert.equal(rejected(""), "missing YAML frontmatter");
});

test("rejects invalid YAML and non-object YAML with distinct reasons", () => {
  assert.match(rejected("---\nname: [\n---\nBody"), /^invalid YAML frontmatter:/);
  assert.equal(rejected("---\n- one\n- two\n---\nBody"), "missing YAML frontmatter");
  assert.equal(rejected("---\n42\n---\nBody"), "missing YAML frontmatter");
});

test("requires both a name and a description", () => {
  const reason = "frontmatter requires name and description";
  assert.equal(rejected("---\ndescription: Only description\n---\n"), reason);
  assert.equal(rejected("---\nname: only-name\n---\n"), reason);
  assert.equal(rejected('---\nname: only-name\ndescription: ""\n---\n'), reason);
  assert.equal(rejected("---\nname: 3\ndescription: Number name\n---\n"), reason);
});

test("rejects non-kebab-case names with the offending name in the reason", () => {
  assert.equal(
    rejected("---\nname: Bad_Name\ndescription: x\n---\n"),
    'invalid skill name "Bad_Name"',
  );
  assert.equal(rejected("---\nname: a--b\ndescription: x\n---\n"), 'invalid skill name "a--b"');
  assert.equal(rejected("---\nname: -a\ndescription: x\n---\n"), 'invalid skill name "-a"');
});

test("carries a valid whenToUse and ignores a mistyped one", () => {
  assert.equal(
    parsed(file("name: guide\ndescription: x\nwhenToUse: Routing hint\n")).whenToUse,
    "Routing hint",
  );
  assert.equal(parsed(file("name: guide\ndescription: x\nwhenToUse: 3\n")).whenToUse, undefined);
});

test("accepts every string boolean spelling of disable-model-invocation", () => {
  for (const spell of ['"true"', '"TRUE"', '"yes"', '"ON"', '"1"']) {
    const value = parsed(
      file("name: b\ndescription: x\ndisable-model-invocation: " + spell + "\n"),
    );
    assert.equal(value.invocation.modelInvocable, false, spell);
    assert.equal(value.invocation.userInvocable, true, spell);
  }
  for (const spell of ['"false"', '"FALSE"', '"no"', '"OFF"', '"0"']) {
    const value = parsed(
      file("name: b\ndescription: x\ndisable-model-invocation: " + spell + "\n"),
    );
    assert.equal(value.invocation.modelInvocable, true, spell);
  }
  for (const spell of ['"yes"', '"ON"']) {
    const value = parsed(file("name: b\ndescription: x\nuser-invocable: " + spell + "\n"));
    assert.equal(value.invocation.userInvocable, true, spell);
  }
});

test("accepts real booleans and numeric 1/0 values", () => {
  const disabled = parsed(file("name: b\ndescription: x\ndisable-model-invocation: true\n"));
  assert.equal(disabled.invocation.modelInvocable, false);
  const enabled = parsed(file("name: b\ndescription: x\ndisable-model-invocation: false\n"));
  assert.equal(enabled.invocation.modelInvocable, true);

  const userOff = parsed(file("name: b\ndescription: x\nuser-invocable: false\n"));
  assert.equal(userOff.invocation.userInvocable, false);
  const userOn = parsed(file("name: b\ndescription: x\nuser-invocable: true\n"));
  assert.equal(userOn.invocation.userInvocable, true);

  const numeric =
    "---\nname: b\ndescription: x\ndisable-model-invocation: 1\nuser-invocable: 0\n---\n";
  const value = parsed(numeric);
  assert.equal(value.invocation.modelInvocable, false);
  assert.equal(value.invocation.userInvocable, false);
});

test("rejects invalid invocation values and every legacy key", () => {
  for (const spell of ["maybe", "2", "null"]) {
    const reason = rejected(
      file("name: b\ndescription: x\ndisable-model-invocation: " + spell + "\n"),
    );
    assert.match(reason, /^invalid invocation frontmatter:/, spell);
  }
  for (const legacy of ["disableModelInvocation", "modelInvocable", "userInvocable"]) {
    const reason = rejected(file("name: b\ndescription: x\n" + legacy + ": true\n"));
    assert.match(reason, /^invalid invocation frontmatter:/, legacy);
    assert.ok(reason.includes("unsupported"), legacy);
  }
});

test("tolerates extra frontmatter keys", () => {
  const value = parsed(
    file("name: extra\ndescription: x\nlicense: MIT\nmetadata:\n  owner: someone\n"),
  );
  assert.equal(value.name, "extra");
  assert.equal(value.content, "Body");
});
