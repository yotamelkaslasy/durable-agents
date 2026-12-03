import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import {
  checkPinnedDeclarations,
  checkWorkspaceManifest,
  checkWorkspaceProtocol,
  DEPENDENCY_SECTIONS,
  findWorkspaceViolations,
  readWorkspaceManifests,
} from "./check-workspace-constraints.ts";

const ROOT_VERSION = "1.0.0";
const PINNED_NAMES = [
  "@earendil-works/chord",
  "@earendil-works/pi-ai",
  "@earendil-works/pi-codemode",
  "@earendil-works/pi-durable",
  "@earendil-works/pi-telemetry",
] as const;
const PINNED_VERSION = "1.5.0";
/** One lock catalog tuple: package, recorded specifier, resolved version. */
type LockEntry = [string, string, string];
let temp: string;

function write(relativePath: string, content: string): void {
  const file = join(temp, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function json(relativePath: string, value: unknown): void {
  write(relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { name: "fixture-member", version: ROOT_VERSION, private: true, ...overrides };
}

function workspaceFile(content: string): void {
  write("pnpm-workspace.yaml", content);
}

/** The five catalog entries, with overrides and omissions for a failing fixture. */
function catalogLines(
  overrides: Record<string, string> = {},
  omit: readonly string[] = [],
): string[] {
  return PINNED_NAMES.filter((name) => !omit.includes(name)).map(
    (name) => `"${name}": ${overrides[name] ?? PINNED_VERSION}`,
  );
}

/** A workspace file with the given member globs and catalog lines. */
function workspaceFileWithCatalog(patterns: string[], lines: string[]): void {
  const members = patterns.map((pattern) => `  - "${pattern}"`).join("\n");
  const entries = lines.map((line) => `  ${line}`).join("\n");
  workspaceFile(`packages:\n${members}\ncatalog:\n${entries}\n`);
}

function workspace(...patterns: string[]): void {
  workspaceFileWithCatalog(patterns, catalogLines());
}

/** The default member globs with the five pins, overridden or omitted as asked. */
function workspaceWithCatalog(
  overrides: Record<string, string> = {},
  omit: readonly string[] = [],
): void {
  workspaceFileWithCatalog(["apps/*", "packages/*"], catalogLines(overrides, omit));
}

/** A lockfile whose `catalogs.default` records one entry per tuple. */
function lockWithCatalog(
  entries: LockEntry[] = PINNED_NAMES.map((name): LockEntry => [
    name,
    PINNED_VERSION,
    PINNED_VERSION,
  ]),
): void {
  const body = entries
    .map(
      ([name, specifier, version]) =>
        `    '${name}':\n      specifier: ${specifier}\n      version: ${version}`,
    )
    .join("\n");
  write("pnpm-lock.yaml", `lockfileVersion: '9.0'\n\ncatalogs:\n  default:\n${body}\n`);
}

function rootManifest(fields: Record<string, unknown> = {}): void {
  json("package.json", { name: "fixture-root", private: true, version: ROOT_VERSION, ...fields });
}

/** A workspace with one app and one package member, both satisfying every rule. */
function greenWorkspace(): void {
  workspace("apps/*", "packages/*");
  rootManifest();
  lockWithCatalog();
  json("apps/app/package.json", manifest({ name: "fixture-app", scripts: { build: "vp build" } }));
  json(
    "packages/pkg/package.json",
    manifest({
      name: "@durable-agents/pkg",
      dependencies: { "@durable-agents/contracts": "workspace:*" },
      devDependencies: { typescript: "^5.6.0" },
    }),
  );
}

function reasons(): string[] {
  return findWorkspaceViolations(temp).map((violation) => `${violation.path}: ${violation.reason}`);
}

before(() => {
  temp = mkdtempSync(join(tmpdir(), "da-workspace-constraints-"));
});

beforeEach(() => {
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp);
});

after(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe("the workspace constraints gate", () => {
  it("passes a well-formed workspace", () => {
    greenWorkspace();
    assert.deepEqual(reasons(), []);
  });

  it("rejects a member that is not private", () => {
    greenWorkspace();
    json("apps/app/package.json", manifest({ private: false }));
    assert.match(reasons().join("\n"), /apps\/app\/package.json: "private": true is required/);
  });

  it("rejects a member version that differs from the root", () => {
    greenWorkspace();
    json("packages/pkg/package.json", manifest({ version: "0.2.0" }));
    assert.match(
      reasons().join("\n"),
      /packages\/pkg\/package.json: version "0.2.0" must equal the root version "1.0.0"/,
    );
  });

  it("rejects a local dependency that is not workspace:*", () => {
    greenWorkspace();
    json(
      "packages/pkg/package.json",
      manifest({ dependencies: { "@durable-agents/contracts": "^0.1.0" } }),
    );
    assert.match(
      reasons().join("\n"),
      /"@durable-agents\/contracts" in dependencies must use "workspace:\*"/,
    );
  });

  it("rejects a build script in a packages/* member", () => {
    greenWorkspace();
    json("packages/pkg/package.json", manifest({ scripts: { build: "tsc" } }));
    assert.match(
      reasons().join("\n"),
      /packages\/pkg\/package.json: a packages\/\* member declares a "build" script/,
    );
  });

  it("keeps the apps/* build script legal", () => {
    greenWorkspace();
    json("apps/app/package.json", manifest({ scripts: { build: "react-router build" } }));
    assert.deepEqual(reasons(), []);
  });

  it("rejects a dist-tag specifier", () => {
    for (const spec of ["latest", "next", "*"]) {
      greenWorkspace();
      json("apps/app/package.json", manifest({ dependencies: { react: spec } }));
      assert.match(
        reasons().join("\n"),
        /"react" in dependencies uses the dist-tag/,
        `expected "${spec}" to be rejected`,
      );
    }
  });

  it("rejects a path, git or URL specifier", () => {
    for (const spec of [
      "file:../react",
      "link:../react",
      "git+https://example.com/react.git",
      "https://example.com/react.tgz",
    ]) {
      greenWorkspace();
      json("apps/app/package.json", manifest({ dependencies: { react: spec } }));
      assert.match(
        reasons().join("\n"),
        /"react" in dependencies uses the (path|git or URL) spec/,
        `expected "${spec}" to be rejected`,
      );
    }
  });

  it("accepts semver ranges, named catalogs and npm aliases", () => {
    greenWorkspace();
    json(
      "apps/app/package.json",
      manifest({
        dependencies: {
          bare: "1.2.3",
          caret: "^1.2.3",
          tilde: "~2.0.0",
          range: ">=1.2.3 <2.0.0",
          alternatives: "^1.2.3 || ~2.0.0",
          hyphen: "1.2.3 - 2.0.0",
          partial: "1.2",
          xrange: "1.2.x",
          wildcard: "1.*",
          prerelease: "1.4.0-rc.1",
          catalog: "catalog:",
          namedCatalog: "catalog:react",
          alias: "npm:@voidzero-dev/vite-plus-core@1.4.0",
          unprefixedAlias: "npm:prettier@^3.0.0",
        },
      }),
    );
    assert.deepEqual(reasons(), []);
  });

  it("rejects a literal Pi pin in any dependency section", () => {
    for (const section of DEPENDENCY_SECTIONS) {
      greenWorkspace();
      json(
        "packages/pkg/package.json",
        manifest({ [section]: { "@earendil-works/pi-durable": PINNED_VERSION } }),
      );
      assert.ok(
        reasons().some((reason) =>
          reason.includes(
            `packages/pkg/package.json: "@earendil-works/pi-durable" in ${section} declares "${PINNED_VERSION}"`,
          ),
        ),
        `expected ${section} to be checked`,
      );
    }
  });

  it("accepts the five pins declared as catalog:", () => {
    greenWorkspace();
    json(
      "apps/app/package.json",
      manifest({
        dependencies: Object.fromEntries(PINNED_NAMES.map((name) => [name, "catalog:"])),
      }),
    );
    assert.deepEqual(reasons(), []);
  });

  it("rejects a pinned package that has no catalog entry", () => {
    greenWorkspace();
    workspaceWithCatalog({}, ["@earendil-works/chord"]);
    assert.match(
      reasons().join("\n"),
      /pnpm-workspace\.yaml: "@earendil-works\/chord" has no catalog entry/,
    );
  });

  it("rejects a catalog pin that is not an exact version", () => {
    greenWorkspace();
    workspaceWithCatalog({ "@earendil-works/pi-ai": "^1.5.0" });
    assert.match(
      reasons().join("\n"),
      /pnpm-workspace\.yaml: "@earendil-works\/pi-ai" is "\^1\.5\.0"; the five Pi pins are exact versions/,
    );
  });

  it("rejects a lock that disagrees with the catalog", () => {
    greenWorkspace();
    lockWithCatalog(
      PINNED_NAMES.map((name): LockEntry => [
        name,
        name === "@earendil-works/chord" ? "1.4.0" : PINNED_VERSION,
        name === "@earendil-works/pi-ai" ? "1.4.0" : PINNED_VERSION,
      ]),
    );
    const found = reasons().join("\n");
    assert.match(
      found,
      /pnpm-lock\.yaml: "@earendil-works\/chord" records specifier "1\.4\.0" but pnpm-workspace\.yaml pins "1\.5\.0"/,
    );
    assert.match(
      found,
      /pnpm-lock\.yaml: "@earendil-works\/pi-ai" resolved to "1\.4\.0" but pnpm-workspace\.yaml pins "1\.5\.0"/,
    );
  });

  it("rejects a pinned package the lock never recorded", () => {
    greenWorkspace();
    lockWithCatalog(
      PINNED_NAMES.filter((name) => name !== "@earendil-works/pi-telemetry").map(
        (name): LockEntry => [name, PINNED_VERSION, PINNED_VERSION],
      ),
    );
    assert.match(
      reasons().join("\n"),
      /pnpm-lock\.yaml: "@earendil-works\/pi-telemetry" has no "catalogs\.default" entry/,
    );
  });

  it("fails loud when the lockfile is missing", () => {
    greenWorkspace();
    rmSync(join(temp, "pnpm-lock.yaml"));
    assert.throws(() => findWorkspaceViolations(temp), /pnpm-lock\.yaml: cannot read the lockfile/);
  });

  it("fails loud on a catalog shape this reader does not implement", () => {
    greenWorkspace();
    workspaceFile(
      'packages:\n  - "apps/*"\n  - "packages/*"\ncatalog:\n  default:\n    react: 1.0.0\n',
    );
    assert.throws(() => findWorkspaceViolations(temp), /unsupported "catalog:" entry/);
  });

  it("reads the member globs and their manifests", () => {
    greenWorkspace();
    const manifests = readWorkspaceManifests(temp);
    assert.deepEqual(
      manifests.map((member) => member.path),
      ["apps/app/package.json", "packages/pkg/package.json"],
    );
  });

  it("rejects a dependency section that is not an object", () => {
    greenWorkspace();
    json("apps/app/package.json", manifest({ dependencies: ["react"] }));
    assert.match(reasons().join("\n"), /"dependencies" must be an object/);
  });

  it("fails loud when the packages block is missing", () => {
    rootManifest();
    workspaceFile("catalogMode: prefer\n");
    assert.throws(() => findWorkspaceViolations(temp), /expected a top-level "packages:" block/);
  });

  it("fails loud on an inline or empty packages list", () => {
    rootManifest();
    workspaceFile("packages: []\n");
    assert.throws(() => findWorkspaceViolations(temp), /must be a block list of globs/);

    workspaceFile("packages:\n\ncatalogMode: prefer\n");
    assert.throws(() => findWorkspaceViolations(temp), /"packages:" is empty/);
  });

  it("fails loud on an entry that is not a glob item", () => {
    rootManifest();
    workspaceFile("packages:\n  apps/*\n");
    assert.throws(() => findWorkspaceViolations(temp), /unsupported "packages:" entry/);
  });

  it("fails loud on a nested glob", () => {
    rootManifest();
    workspace("packages/**");
    assert.throws(() => findWorkspaceViolations(temp), /unsupported wildcard in member glob/);
  });

  it("fails loud on a glob that matches nothing", () => {
    rootManifest();
    workspace("missing/*");
    assert.throws(() => findWorkspaceViolations(temp), /matches no package directory/);
  });

  it("fails loud on a matched directory with no manifest", () => {
    rootManifest();
    workspace("packages/*");
    mkdirSync(join(temp, "packages/empty"), { recursive: true });
    assert.throws(() => findWorkspaceViolations(temp), /has no package.json/);
  });

  it("fails loud on a member manifest that does not parse", () => {
    greenWorkspace();
    write("packages/pkg/package.json", "{");
    assert.throws(() => findWorkspaceViolations(temp), /package.json is not valid JSON/);
  });

  it("fails loud when the root version is missing", () => {
    workspace("apps/*");
    json("package.json", { name: "fixture-root", private: true });
    assert.throws(() => findWorkspaceViolations(temp), /"version" is required/);
  });

  it("accepts the repository workspace", () => {
    const repositoryRoot = join(import.meta.dirname, "..");
    assert.deepEqual(findWorkspaceViolations(repositoryRoot), []);

    const paths = readWorkspaceManifests(repositoryRoot).map((member) => member.path);
    assert.ok(paths.includes("apps/web/package.json"));
    assert.ok(paths.includes("packages/contracts/package.json"));
  });
});

describe("the per-manifest checks", () => {
  it("returns reasons without repeating the manifest path", () => {
    const member = {
      path: "packages/x/package.json",
      manifest: { version: "9.9.9" },
    };
    const found = checkWorkspaceManifest(member, ROOT_VERSION);
    assert.ok(found.some((reason) => /"private": true is required/.test(reason)));
    assert.ok(found.some((reason) => /must equal the root version/.test(reason)));
    for (const reason of found) assert.ok(!reason.includes(member.path));
  });

  it("checks the protocol in every dependency section", () => {
    const member = {
      path: "packages/x/package.json",
      manifest: {
        peerDependencies: { "@durable-agents/contracts": "^0.1.0" },
        optionalDependencies: { react: "latest" },
      },
    };
    const found = checkWorkspaceProtocol(member).join("\n");
    assert.match(found, /"@durable-agents\/contracts" in peerDependencies/);
    assert.match(found, /"react" in optionalDependencies uses the dist-tag/);
  });

  it("requires the catalog for a pinned package in every section", () => {
    const member = {
      path: "packages/x/package.json",
      manifest: {
        peerDependencies: { "@earendil-works/chord": PINNED_VERSION },
        devDependencies: { "@earendil-works/pi-ai": "catalog:" },
      },
    };
    const found = checkPinnedDeclarations(member).join("\n");
    assert.match(
      found,
      /"@earendil-works\/chord" in peerDependencies declares "1\.5\.0"; the five Pi packages are pinned once in the workspace catalog — use "catalog:"/,
    );
    assert.ok(!found.includes("pi-ai"));
  });
});
