import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createReloadPort, isSelfdev, runBackendTypecheck, SELFDEV_ENV } from "./reload.js";

/**
 * The app's reload seam: the supervisor marker, the typecheck gate's red and green
 * answers, and the port's two calls. The gate runs the package's real compiler against
 * a throwaway project, so a broken program is proven to fail the validation rather
 * than being inferred from a flag.
 */

const temporaryDirs: string[] = [];

async function tempProject(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "da-reload-"));
  temporaryDirs.push(dir);
  await writeFile(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: "nodenext",
        moduleResolution: "nodenext",
        target: "ES2023",
      },
      include: ["*.ts"],
    }),
  );
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content);
  }
  return dir;
}

after(async () => {
  await Promise.all(
    temporaryDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

test("the supervisor marker is the only switch that installs the reload seam", () => {
  assert.equal(isSelfdev({}), false);
  assert.equal(isSelfdev({ [SELFDEV_ENV]: "0" }), false);
  assert.equal(isSelfdev({ [SELFDEV_ENV]: "1" }), true);
  assert.equal(createReloadPort({ env: {}, onApplied: () => {} }), undefined);
  const applied: number[] = [];
  const port = createReloadPort({
    env: { [SELFDEV_ENV]: "1" },
    onApplied: () => applied.push(1),
    validate: async () => ({ ok: true }),
  });
  assert.ok(port);
  port.apply();
  assert.deepEqual(applied, [1]);
});

test("a clean program passes the gate", async () => {
  const dir = await tempProject({
    "clean.ts": "export const value: string = 'ok';\n",
  });
  const validation = await runBackendTypecheck({ directory: dir });
  assert.deepEqual(validation, { ok: true });
});

test("a type error fails the gate and names the compiler diagnostic", async () => {
  const dir = await tempProject({
    "broken.ts": "export const value: string = 1;\n",
  });
  const validation = await runBackendTypecheck({ directory: dir });
  assert.equal(validation.ok, false);
  if (validation.ok) return;
  assert.match(validation.diagnostics, /error TS/);
  assert.match(validation.diagnostics, /broken\.ts/);
});
