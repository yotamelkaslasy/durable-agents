import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const appRoot = import.meta.dirname;
const repoRoot = join(appRoot, "..", "..", "..");
const packagesRoot = join(repoRoot, "packages");
const connectionSrc = join(packagesRoot, "client-connection", "src");
const connectionOpener = join(connectionSrc, "connect.ts");
const clientProvider = join(appRoot, "client.tsx");
const chordModule = "@earendil-works/chord";

/** The one chord import allowed outside the connection package: a JSON type, not the transport. */
const JSON_VALUE_IMPORT = 'import type { JsonValue } from "@earendil-works/chord/json"';

function sources(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...sources(path));
    else if (/\.(ts|tsx)$/.test(entry) && !entry.includes(".test.")) found.push(path);
  }
  return found;
}

/** Client package source directories, so a new `packages/client-*` is scanned without an edit. */
function clientPackageSources(): string[] {
  return readdirSync(packagesRoot)
    .filter(
      (name) => name.startsWith("client-") && statSync(join(packagesRoot, name)).isDirectory(),
    )
    .map((name) => join(packagesRoot, name, "src"));
}

/** Every production source the browser ships: the app and the client packages. */
function browserSources(): string[] {
  return [appRoot, ...clientPackageSources()].flatMap(sources);
}

/** Path relative to the repo root, so a failure names the file a reviewer opens. */
function id(file: string): string {
  return relative(repoRoot, file).split("\\").join("/");
}

function mentionsChord(source: string): boolean {
  return source.includes(chordModule);
}

/** The single allowed chord import statement, whitespace-normalized. */
function isJsonValueTypeImport(source: string): boolean {
  const statements = [...source.matchAll(/import[^;]*?from\s+"@earendil-works\/chord"/g)].map(
    (match) => match[0].replace(/\s+/g, " ").trim(),
  );
  return statements.length === 1 && statements[0] === JSON_VALUE_IMPORT;
}

const isConnectionSource = (file: string): boolean => file.startsWith(connectionSrc + "/");

describe("the browser chord seam", () => {
  it("lets only the connection package import the Chord client", () => {
    // Outside the connection package the module may appear only as the bare `JsonValue` type
    // import; the occurrence count also catches a dynamic import or a second reference in one file.
    const offenders = browserSources().filter((file) => {
      if (isConnectionSource(file)) return false;
      const source = readFileSync(file, "utf8");
      if (!mentionsChord(source)) return false;
      const occurrences = source.split(chordModule).length - 1;
      return occurrences !== 1 || !isJsonValueTypeImport(source);
    });
    expect(offenders.map(id)).toEqual([]);
  });

  it("opens the socket in exactly one file: packages/client-connection/src/connect.ts", () => {
    // `new window.WebSocket` and `new globalThis.WebSocket` are the same socket; match them too.
    const openers = browserSources().filter((file) =>
      /new\s+(?:window\.|globalThis\.)?WebSocket\b/.test(readFileSync(file, "utf8")),
    );
    expect(openers.map(id)).toEqual([id(connectionOpener)]);
  });

  it("opens the local link in exactly one place: the connection package's connectLocal", () => {
    // connect.ts defines the socket opener; client.ts may call it once. A sibling module in
    // the connection package that opened a link itself would be a second connection.
    const users = browserSources().filter((file) =>
      /\bopenLocalLink\b/.test(readFileSync(file, "utf8")),
    );
    expect(users.map(id).sort()).toEqual(
      [id(connectionOpener), id(join(connectionSrc, "client.ts"))].sort(),
    );
  });

  it("binds the Chord client host in exactly one file: connect.ts", () => {
    const hostUsers = browserSources().filter((file) => {
      const source = readFileSync(file, "utf8");
      return /\bcreateHost\b/.test(source) || /\bwebSocketLink\b/.test(source);
    });
    expect(hostUsers.map(id)).toEqual([id(connectionOpener)]);
  });

  it("lets only the app's provider call the connection package", () => {
    // Route modules and feature code consume `useClient()`; a second caller — in the app or in
    // another client package — would open a second connect path (and a second socket) behind the
    // provider's back.
    const callers = browserSources().filter((file) =>
      readFileSync(file, "utf8").includes("@durable-agents/client-connection"),
    );
    expect(callers.map(id).sort()).toEqual([id(clientProvider)]);
  });
});
