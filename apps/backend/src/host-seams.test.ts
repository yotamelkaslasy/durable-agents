import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * The composition-root seams. These are ownership invariants the decomposition
 * established; a source scan is the cheapest honest gate because the facts are "which
 * module owns this" rather than a runtime behavior:
 *
 * - only the composition host, the process controller entry, and the operator CLI
 *   acquire the data-directory claim; controller generations borrow it,
 * - one owner of the per-conversation view caches (no module-level map; the presenter
 *   holds no copies),
 * - one `Harness.open` caller (the harness step),
 * - the public `Host` assembled from the six capability binders, not hand-written.
 */
const src = dirname(fileURLToPath(import.meta.url));

async function sources(dir: string, path = dir): Promise<Array<{ path: string; text: string }>> {
  const entries = await readdir(path, { withFileTypes: true });
  const files: Array<{ path: string; text: string }> = [];
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === "fixtures") continue;
      files.push(...(await sources(dir, join(path, entry.name))));
      continue;
    }
    if (!entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
    // Test-support modules are not production owners: the scripted harness and mock
    // catalog exist only for suites.
    if (path.endsWith("testing") || entry.name.endsWith("test-harness.ts")) continue;
    const file = join(path, entry.name);
    files.push({ path: file, text: await readFile(file, "utf8") });
  }
  return files;
}

test("only process owners acquire the data-directory lock; generations borrow it", async () => {
  const all = await sources(src);
  const openers = all
    .filter((file) => file.text.includes("acquireDataDirLock("))
    .map((file) => file.path)
    .sort();
  assert.deepEqual(
    openers,
    [join(src, "host.ts"), join(src, "main.ts"), join(src, "sessions-cli.ts")].sort(),
    "only the host convenience opener, process controller and operator CLI claim the store",
  );
});

test("no module-level mutable cache owns session state", async () => {
  const all = await sources(src);
  const moduleCaches = all.filter((file) =>
    /^const [A-Za-z_$][A-Za-z0-9_$]* = new (Map|Set)</m.test(file.text),
  );
  assert.deepEqual(
    moduleCaches.map((file) => file.path),
    [],
    "a module-level map would be a second owner across processes and test hosts",
  );
});

test("the presentation pipeline reads the view cache, never its own copies", async () => {
  const presentation = await readFile(join(src, "view/presentation.ts"), "utf8");
  assert.doesNotMatch(presentation, /new (Map|Set)</, "the presenter holds no cached facts");
});

test("only the harness step opens the harness", async () => {
  const all = await sources(src);
  const openers = all.filter((file) => file.text.includes("Harness.open("));
  assert.deepEqual(
    openers.map((file) => file.path),
    [join(src, "open/harness.ts")],
    "the harness is opened by its step, never by the root directly",
  );
});

test("the composition root assembles the Host from the capability binders", async () => {
  const host = await readFile(join(src, "host.ts"), "utf8");
  const surface = await readFile(join(src, "wire/surface.ts"), "utf8");
  for (const binder of [
    "bindSessionWire",
    "bindWorkspaceWire",
    "bindPolicyWire",
    "bindProjectWire",
    "bindLspWire",
    "bindSettingsWire",
    "bindJobsWire",
  ]) {
    assert.match(surface, new RegExp(`\\.\\.\\.${binder}\\(`), `${binder} is spread in surface.ts`);
    assert.doesNotMatch(host, new RegExp(`\\.\\.\\.${binder}\\(`), `${binder} is not in host.ts`);
  }
  assert.match(surface, /\): Host \{/, "the surface factory returns the public Host");
});
