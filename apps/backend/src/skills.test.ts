import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fauxAssistantMessage, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { openTestHost } from "./testing/test-host.js";

/**
 * Real-host acceptance for the model-facing skill capability: discovery feeds the
 * catalog context committed before the user entry, and the `skill` tool loads a body.
 * The scripted model callback receives the same request messages the provider would;
 * the catalog is read back from that request, never from a prompt section.
 */

const dirs: string[] = [];

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(prefix = "da-skills-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function skillMarkdown(
  name: string,
  description: string,
  body: string,
  extraFrontmatter = "",
): string {
  return [
    "---",
    `name: ${name}`,
    `description: ${description}`,
    ...(extraFrontmatter === "" ? [] : [extraFrontmatter.trimEnd()]),
    "---",
    "",
    body,
    "",
  ].join("\n");
}

async function writeBundle(root: string, name: string, content: string): Promise<string> {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  const path = join(directory, "SKILL.md");
  await writeFile(path, content);
  return path;
}

/** The newest catalog text this request carried as a sourced user message, or "". */
function catalogOf(context: TranscriptContext | undefined): string {
  let catalog = "";
  for (const message of context?.messages ?? []) {
    const text = messageText(message);
    if (text.includes("<available_skills>")) catalog = text;
  }
  return catalog;
}

/** One pi-ai message's text blocks, joined; strings pass through unchanged. */
function messageText(message: { readonly content: unknown }): string {
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((block) => {
      if (typeof block !== "object" || block === null) return [];
      const { type, text } = block as { type?: unknown; text?: unknown };
      return type === "text" && typeof text === "string" ? [text] : [];
    })
    .join("");
}

const ALPHA_BODY = "Alpha body. Follow it.";
const ALPHA_DESCRIPTION_ESCAPED = "Alpha routing &lt;&amp;&gt; description";

test("the catalog section lists model-invocable skills only and the skill tool loads one", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await mkdir(join(userAgentsHome, "skills"), { recursive: true });
  await writeBundle(
    projectRoot,
    "alpha",
    skillMarkdown("alpha", "Alpha routing <&> description", ALPHA_BODY),
  );
  await writeBundle(
    projectRoot,
    "hidden-user",
    skillMarkdown(
      "hidden-user",
      "User-only routing",
      "User-only body.",
      "disable-model-invocation: true",
    ),
  );
  await writeFile(
    join(userAgentsHome, "skills", "gamma.md"),
    skillMarkdown("gamma", "Gamma routing", "Gamma body."),
  );

  const captured: (TranscriptContext | undefined)[] = [];
  let calls = 0;
  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
    reply: (_prompt, context) => {
      captured.push(context);
      calls += 1;
      if (calls === 1) {
        return fauxAssistantMessage([fauxToolCall("skill", { name: "alpha" }, { id: "skill-1" })], {
          stopReason: "toolUse",
        });
      }
      return "done";
    },
  });
  try {
    await host.submit("use the skills", "skills-catalog-1");
    const catalog = catalogOf(captured[0]);
    assert.match(catalog, /<available_skills>/);
    assert.match(catalog, /<\/available_skills>/);
    assert.ok(catalog.includes(`- \`alpha\`: ${ALPHA_DESCRIPTION_ESCAPED}`), catalog);
    assert.ok(catalog.includes("- `gamma`: Gamma routing"), catalog);
    assert.equal(catalog.includes("hidden-user"), false);
    assert.ok(catalog.indexOf("alpha") < catalog.indexOf("gamma"), "catalog sorts by name");

    // The catalog is a sourced context record, so the transcript's context row can draw
    // it: source, form and the names it listed reach the wire view.
    const view = await host.snapshot();
    const catalogContext = view.entries.find(
      (entry) => entry.kind === "da.context" && entry.context?.source === "skill-catalog",
    )?.context;
    assert.ok(catalogContext !== undefined);
    assert.equal(catalogContext.producer, "host");
    assert.equal(catalogContext.form, "catalog");
    assert.deepEqual(catalogContext.skills, ["alpha", "gamma"]);
    const calls2 = view.entries.flatMap((entry) => entry.tools ?? []);
    const skillCall = calls2.find((call) => call.name === "skill");
    assert.ok(skillCall, "the skill tool call is in the transcript");
    const output = skillCall.output ?? "";
    assert.match(output, /<skill_content name="alpha">/);
    assert.match(output, /<skill_resources>\nBase directory for this skill: /);
    assert.match(output, /<skill_instructions>\nAlpha body\. Follow it\.\n<\/skill_instructions>/);
    const details = skillCall.details as
      | { name?: unknown; provider?: unknown; path?: unknown }
      | undefined;
    assert.equal(details?.name, "alpha");
    assert.equal(details?.provider, "filesystem");
    assert.equal(typeof details?.path, "string");
  } finally {
    await host.close();
  }
});

test("a description edit refreshes the next request's section while a body-only edit changes only loads", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const skillPath = await writeBundle(
    join(workspace, ".agents", "skills"),
    "alpha",
    skillMarkdown("alpha", "First description", "First body."),
  );

  const captured: (TranscriptContext | undefined)[] = [];
  let calls = 0;
  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
    reply: (_prompt, context) => {
      captured.push(context);
      calls += 1;
      if (calls === 3) {
        return fauxAssistantMessage([fauxToolCall("skill", { name: "alpha" }, { id: "skill-2" })], {
          stopReason: "toolUse",
        });
      }
      return "done";
    },
  });
  try {
    await host.submit("first", "skills-refresh-1");
    assert.match(catalogOf(captured[0]), /First description/);

    await writeFile(skillPath, skillMarkdown("alpha", "Second description", "First body."));
    await host.submit("second", "skills-refresh-2");
    assert.match(catalogOf(captured[1]), /Second description/);

    await writeFile(skillPath, skillMarkdown("alpha", "Second description", "Second body."));
    await host.submit("third", "skills-refresh-3");
    assert.match(catalogOf(captured[2]), /Second description/);

    const view = await host.snapshot();
    const skillCall = view.entries
      .flatMap((entry) => entry.tools ?? [])
      .filter((call) => call.name === "skill")
      .at(-1);
    assert.ok(skillCall);
    assert.match(
      skillCall.output ?? "",
      /<skill_instructions>\nSecond body\.\n<\/skill_instructions>/,
    );
  } finally {
    await host.close();
  }
});

test("invalid skill files are skipped and an empty catalog adds no context", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  // No frontmatter: warn-and-skip, never a failed turn.
  await writeBundle(projectRoot, "broken", "no frontmatter here\n");
  // A legacy invocation key drops only that skill.
  await writeBundle(
    projectRoot,
    "legacy",
    skillMarkdown("legacy", "Legacy key", "Legacy body.", "disableModelInvocation: true"),
  );
  // A flat invalid file is skipped too.
  await writeFile(join(projectRoot, "flat-broken.md"), "---\nname: 42\n---\nbody\n");

  const captured: (TranscriptContext | undefined)[] = [];
  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
    reply: (_prompt, context) => {
      captured.push(context);
      return "done";
    },
  });
  try {
    await host.submit("hello", "skills-invalid-1");
    assert.equal(catalogOf(captured[0]), "");
    const view = await host.snapshot();
    assert.equal(
      view.entries.some((entry) => entry.context?.source === "skill-catalog"),
      false,
    );
    assert.equal(
      view.entries.some((entry) => entry.error !== undefined),
      false,
    );
  } finally {
    await host.close();
  }
});

test("the skill tool refuses a user-only or unknown skill without failing the run", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await writeBundle(
    projectRoot,
    "hidden-user",
    skillMarkdown(
      "hidden-user",
      "User-only routing",
      "User-only body.",
      "disable-model-invocation: true",
    ),
  );

  let calls = 0;
  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
    reply: () => {
      calls += 1;
      if (calls === 1) {
        return fauxAssistantMessage(
          [fauxToolCall("skill", { name: "hidden-user" }, { id: "skill-user-only" })],
          { stopReason: "toolUse" },
        );
      }
      if (calls === 2) {
        return fauxAssistantMessage(
          [fauxToolCall("skill", { name: "missing" }, { id: "skill-missing" })],
          {
            stopReason: "toolUse",
          },
        );
      }
      return "done";
    },
  });
  try {
    const settled = await host.submit("try a skill", "skills-refusal-1");
    assert.equal(settled.status, "done");
    const results = (await host.snapshot()).entries
      .flatMap((entry) => entry.tools ?? [])
      .filter((call) => call.name === "skill");
    assert.equal(results.length, 2);
    assert.equal(results[0]?.rowState, "error");
    assert.match(results[0]?.output ?? "", /not available for model invocation/);
    assert.equal(results[1]?.rowState, "error");
    assert.match(results[1]?.output ?? "", /unknown or no longer available/);
  } finally {
    await host.close();
  }
});

test("only the model's skill load counts as a use", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const dataDir = join(dir, "data");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await writeBundle(projectRoot, "alpha", skillMarkdown("alpha", "Alpha routing", "Alpha body."));

  let calls = 0;
  const host = await openTestHost({
    dataDir,
    workspace,
    skillRoots: { userAgentsHome },
    reply: () => {
      calls += 1;
      if (calls === 1) {
        return fauxAssistantMessage([fauxToolCall("skill", { name: "alpha" }, { id: "use-1" })], {
          stopReason: "toolUse",
        });
      }
      return "done";
    },
  });
  try {
    await host.submit("load alpha", "skill-use-1");
    const sidecar = join(dataDir, "skills", ".usage.json");
    const afterLoad = JSON.parse(await readFile(sidecar, "utf8")) as {
      skills: Record<string, { useCount: number }>;
    };
    assert.equal(afterLoad.skills["alpha"]?.useCount, 1);

    // Neither the preview read nor the `/name` gesture is a model-initiated load.
    await host.skillContent(host.rootSessionId, "alpha");
    await host.submit("/alpha run it", "skill-use-2");
    const afterOther = JSON.parse(await readFile(sidecar, "utf8")) as {
      skills: Record<string, { useCount: number }>;
    };
    assert.equal(afterOther.skills["alpha"]?.useCount, 1);
  } finally {
    await host.close();
  }
});

test("listSkills returns the session's user-invocable catalog without activating an agent", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await mkdir(join(userAgentsHome, "skills"), { recursive: true });
  await writeBundle(projectRoot, "alpha", skillMarkdown("alpha", "Alpha routing", "Alpha body."));
  await writeBundle(
    projectRoot,
    "hidden-user",
    skillMarkdown(
      "hidden-user",
      "User-only routing",
      "User-only body.",
      "disable-model-invocation: true",
    ),
  );
  await writeBundle(
    projectRoot,
    "model-only",
    skillMarkdown("model-only", "Model-only routing", "Model-only body.", "user-invocable: false"),
  );
  await writeFile(
    join(userAgentsHome, "skills", "gamma.md"),
    skillMarkdown("gamma", "Gamma routing", "Gamma body."),
  );

  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
  });
  try {
    const skills = await host.listSkills(host.rootSessionId);
    assert.deepEqual(
      skills.map((skill) => skill.name),
      ["alpha", "gamma", "hidden-user"],
    );
    assert.equal(skills[0]?.modelInvocable, true);
    assert.equal(skills[1]?.modelInvocable, true);
    assert.equal(skills[2]?.modelInvocable, false);
    assert.equal(typeof skills[0]?.path, "string");
    await assert.rejects(host.listSkills("not-a-session"));
  } finally {
    await host.close();
  }
});

test("skillContent returns the full definition and an absent value for invalid or unknown names", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await writeBundle(projectRoot, "alpha", skillMarkdown("alpha", "Alpha routing", "Alpha body."));
  await writeBundle(
    projectRoot,
    "model-only",
    skillMarkdown("model-only", "Model-only routing", "Model-only body.", "user-invocable: false"),
  );

  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
  });
  try {
    const content = await host.skillContent(host.rootSessionId, "alpha");
    assert.ok(content);
    assert.equal(content.name, "alpha");
    assert.equal(content.description, "Alpha routing");
    assert.match(content.content, /Alpha body\./);
    assert.equal(typeof content.path, "string");
    assert.equal(await host.skillContent(host.rootSessionId, "Bad Name"), undefined);
    assert.equal(await host.skillContent(host.rootSessionId, "missing"), undefined);
    // The preview read is policy-neutral: a user-disabled skill is still readable.
    const modelOnly = await host.skillContent(host.rootSessionId, "model-only");
    assert.ok(modelOnly);
  } finally {
    await host.close();
  }
});

test("a submitted /name gesture injects the skill before the user entry and marks the user row", async () => {
  const dir = await tempDir();
  const workspace = join(dir, "workspace");
  const userAgentsHome = join(dir, "agents-home");
  const projectRoot = join(workspace, ".agents", "skills");
  await mkdir(projectRoot, { recursive: true });
  await writeBundle(
    projectRoot,
    "demo",
    skillMarkdown("demo", "Demo routing", "Demo body. Follow it."),
  );
  await writeBundle(
    projectRoot,
    "hidden-user",
    skillMarkdown(
      "hidden-user",
      "User-only routing",
      "User-only body.",
      "disable-model-invocation: true",
    ),
  );
  await writeBundle(
    projectRoot,
    "model-only",
    skillMarkdown("model-only", "Model-only routing", "Model-only body.", "user-invocable: false"),
  );

  const requestUserTexts: string[][] = [];
  const host = await openTestHost({
    dataDir: join(dir, "data"),
    workspace,
    skillRoots: { userAgentsHome },
    reply: (_prompt, context) => {
      requestUserTexts.push(
        (context?.messages ?? [])
          .filter((message) => message.role === "user")
          .map((message) => messageText(message)),
      );
      return "done";
    },
  });
  try {
    await host.submit(
      "/demo please follow /hidden-user and /model-only and /missing",
      "skills-invoke-1",
    );
    const entries = (await host.snapshot()).entries;
    const invocations = entries.filter((entry) => entry.kind === "da.skill-invocation");
    assert.deepEqual(
      invocations.map((entry) => entry.skillInvocation?.name),
      ["demo", "hidden-user"],
    );
    const userIndex = entries.findIndex((entry) => entry.kind === "pi.user");
    assert.ok(userIndex >= 0);
    const userEntry = entries[userIndex];
    assert.deepEqual(userEntry?.skillNames, ["demo", "hidden-user"]);
    for (const invocation of invocations) {
      assert.ok(entries.indexOf(invocation) < userIndex);
    }
    assert.match(userEntry?.text ?? "", /\/demo please follow/);
    // The model request carries the rendered bodies before the literal /name prompt,
    // and only for the accepted names.
    const texts = requestUserTexts[0]?.join("\n---\n") ?? "";
    const demoAt = texts.indexOf('<skill_content name="demo">');
    const promptAt = texts.indexOf("/demo please follow");
    assert.ok(demoAt >= 0, texts.slice(0, 400));
    assert.ok(promptAt >= 0, texts.slice(0, 400));
    assert.ok(demoAt < promptAt);
    assert.match(texts, /<skill_instructions>\nDemo body\. Follow it\.\n<\/skill_instructions>/);
    assert.match(texts, /<skill_instructions>\nUser-only body\.\n<\/skill_instructions>/);
    assert.equal(texts.includes('<skill_content name="model-only">'), false);
    assert.equal(texts.includes('<skill_content name="missing">'), false);
  } finally {
    await host.close();
  }
});
