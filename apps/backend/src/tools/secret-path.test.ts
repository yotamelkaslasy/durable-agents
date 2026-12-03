import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ToolResultMessage } from "@earendil-works/pi-ai";
import { isSecretEnvPath, SECRET_PATH_REFUSAL } from "@durable-agents/host-tools";
import {
  cleanupTempDirs,
  openToolHarness,
  scripted,
  tempDir,
  textOf,
  toolTurn,
} from "./test-harness.js";

after(cleanupTempDirs);

function details(result: ToolResultMessage | undefined): Record<string, unknown> {
  return (result?.details ?? {}) as Record<string, unknown>;
}

test("the secret-path predicate covers credential locations case-neutrally", () => {
  for (const path of [
    ".env",
    ".env.local",
    ".ENV",
    "dir/.Env.production",
    ".npmrc",
    ".netrc",
    ".pypirc",
    ".git-credentials",
    ".envrc",
    ".pgpass",
    "credentials",
    "credentials.json",
    "secrets.json",
    "secrets.yaml",
    "dir/secrets.yml",
    "application_default_credentials.json",
    ".docker/config.json",
    "home/.docker/config.json",
    ".aws/config",
    ".kube/config",
    "server.pem",
    "id_rsa.key",
    "store.p12",
    "cert.PFX",
    "app.keystore",
    "AuthKey.p8",
    "release.jks",
    "terraform.tfstate",
    "id_rsa",
    "id_ed25519",
    "id_ecdsa",
    "id_dsa",
    ".git",
    "dir/.git",
    ".ssh",
    "dir\\.ssh\\id_rsa",
  ]) {
    assert.equal(isSecretEnvPath(path), true, path);
  }

  for (const path of [
    ".env.example",
    ".ENV.EXAMPLE",
    "README.md",
    "src/index.ts",
    "environment.ts",
    "credentials.md",
    "config.json",
    "dir/config",
    "spawn.py",
  ]) {
    assert.equal(isSecretEnvPath(path), false, path);
  }
});

test("read, write and edit refuse a secret path with a structured error", async () => {
  const root = await tempDir();
  const workspace = join(root, "ws");
  await mkdir(join(workspace, "sub"), { recursive: true });
  await writeFile(join(workspace, "report.md"), "# Report\n", "utf8");
  await writeFile(join(workspace, ".env"), "SECRET=1\n", "utf8");
  await writeFile(join(workspace, ".env.example"), "SECRET=\n", "utf8");
  await writeFile(join(workspace, "sub", ".git-credentials"), "https://x:y@z\n", "utf8");
  await writeFile(join(workspace, "id_rsa"), "private\n", "utf8");
  await symlink(join(workspace, ".env"), join(workspace, "alias.txt"));

  const harness = await openToolHarness({
    workspace,
    reply: scripted([
      toolTurn("read", { path: "report.md" }, "read-ok"),
      "done",
      toolTurn("read", { path: ".env" }, "read-secret"),
      "done",
      toolTurn("read", { path: "alias.txt" }, "read-alias"),
      "done",
      toolTurn("read", { path: "id_rsa" }, "read-key"),
      "done",
      toolTurn("write", { path: ".env", content: "SECRET=2\n" }, "write-secret"),
      "done",
      toolTurn(
        "edit",
        { path: ".env", edits: [{ oldText: "SECRET=1", newText: "SECRET=2" }] },
        "edit-secret",
      ),
      "done",
      toolTurn("read", { path: ".env.example" }, "read-example"),
      "done",
      // An ordinary write is not refused by the secret policy, but the file gate
      // still needs the observation: read the missing path, then create it.
      toolTurn("read", { path: "notes.txt" }, "read-notes"),
      "done",
      toolTurn("write", { path: "notes.txt", content: "hello\n" }, "write-ok"),
      "done",
    ]),
  });
  try {
    for (let step = 1; step <= 9; step += 1) {
      await harness.run(`step ${step}`, `secret-run-${step}`);
    }
    const results = await harness.toolResults();
    assert.equal(results.length, 9);

    // An ordinary read is untouched by the gate.
    const report = results[0];
    assert.ok(report);
    assert.equal(report.isError, false);
    // The read envelope is the model channel since QW2; the gate leaves an ordinary read alone.
    assert.equal(
      textOf(report),
      "<path>report.md</path>\n<type>file</type>\n<content>\n1: # Report\n\n(End of file - total 1 lines)\n</content>",
    );

    const refused = [
      { index: 1, name: "read" },
      { index: 2, name: "read" },
      { index: 3, name: "read" },
      { index: 4, name: "write" },
      { index: 5, name: "edit" },
    ];
    for (const { index, name } of refused) {
      const result = results[index];
      assert.ok(result, `result ${index}`);
      assert.equal(result.isError, true, `result ${index}`);
      assert.equal(details(result)["code"], SECRET_PATH_REFUSAL, `result ${index}`);
      assert.equal(details(result)["error"] !== undefined, true);
      assert.match(textOf(result), new RegExp(`^Cannot ${name} `));
    }

    // A refused write or edit touched nothing.
    assert.equal(await readFile(join(workspace, ".env"), "utf8"), "SECRET=1\n");

    // The example exception still reads, and an ordinary write still lands.
    const example = results[6];
    assert.ok(example);
    assert.equal(example.isError, false);
    assert.equal(
      textOf(example),
      "<path>.env.example</path>\n<type>file</type>\n<content>\n1: SECRET=\n\n(End of file - total 1 lines)\n</content>",
    );
    const written = results[8];
    assert.ok(written);
    assert.equal(written.isError, false);
    assert.equal(await readFile(join(workspace, "notes.txt"), "utf8"), "hello\n");
  } finally {
    await harness.close();
  }
});
