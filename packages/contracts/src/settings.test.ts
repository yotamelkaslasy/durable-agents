import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  DEFAULT_FILE_REFERENCE_SETTINGS,
  DEFAULT_SESSION_REFERENCE_SETTINGS,
  FileReferenceSettingsSchema,
  HostSettingsSchema,
  hostSettingsDefaults,
  hostSettingsProblem,
  normalizeLspSection,
  SessionReferenceSettingsSchema,
  settingsPatchProblem,
} from "./index.js";

/**
 * The `settings.fileReferences` section's contract: one set of shipped numbers, a
 * schema the wire accepts, and validators that name the field they refuse. The merge
 * behavior is the store's (`apps/backend/src/host-settings.ts`); this file pins the
 * contract half.
 */

test("the file-reference defaults are the shipped numbers, in the host defaults", () => {
  assert.deepEqual(DEFAULT_FILE_REFERENCE_SETTINGS, {
    maxResults: 20,
    maxEntries: 50_000,
    excludedDirectories: [
      ".git",
      "node_modules",
      "dist",
      "build",
      "out",
      "coverage",
      "target",
      ".next",
      ".nuxt",
      ".turbo",
      ".venv",
      "__pycache__",
      ".pytest_cache",
      ".mypy_cache",
      ".gradle",
    ],
  });
  assert.deepEqual(hostSettingsDefaults("mock-1").fileReferences, DEFAULT_FILE_REFERENCE_SETTINGS);
  // `lib` stays discoverable: sources can live there.
  assert.equal(DEFAULT_FILE_REFERENCE_SETTINGS.excludedDirectories.includes("lib"), false);
});

test("the section schema accepts the defaults and refuses a non-positive bound or a bare exclusion", () => {
  assert.equal(Value.Check(FileReferenceSettingsSchema, DEFAULT_FILE_REFERENCE_SETTINGS), true);
  assert.equal(Value.Check(HostSettingsSchema, hostSettingsDefaults("mock-1")), true);
  assert.equal(
    Value.Check(FileReferenceSettingsSchema, {
      ...DEFAULT_FILE_REFERENCE_SETTINGS,
      maxResults: 0,
    }),
    false,
  );
  assert.equal(
    Value.Check(FileReferenceSettingsSchema, {
      ...DEFAULT_FILE_REFERENCE_SETTINGS,
      maxEntries: -1,
    }),
    false,
  );
  assert.equal(
    Value.Check(FileReferenceSettingsSchema, {
      ...DEFAULT_FILE_REFERENCE_SETTINGS,
      excludedDirectories: "node_modules",
    }),
    false,
  );
  assert.equal(
    Value.Check(FileReferenceSettingsSchema, {
      ...DEFAULT_FILE_REFERENCE_SETTINGS,
      excludedDirectories: [""],
    }),
    false,
  );
});

test("the complete-settings validator names each refused file-reference field", () => {
  const defaults = hostSettingsDefaults("mock-1");
  const problems: readonly (readonly [unknown, RegExp])[] = [
    [
      { ...defaults.fileReferences, maxResults: 0 },
      /settings\.fileReferences\.maxResults must be a positive safe integer/,
    ],
    [
      { ...defaults.fileReferences, maxEntries: 0 },
      /settings\.fileReferences\.maxEntries must be a positive safe integer/,
    ],
    [
      { ...defaults.fileReferences, excludedDirectories: "node_modules" },
      /settings\.fileReferences\.excludedDirectories must be an array/,
    ],
    [
      { ...defaults.fileReferences, excludedDirectories: ["node_modules", ""] },
      /settings\.fileReferences\.excludedDirectories\[1\] must be a non-empty directory basename/,
    ],
    [
      { ...defaults.fileReferences, excludedDirectories: ["nested/path"] },
      /settings\.fileReferences\.excludedDirectories\[0\] must be a non-empty directory basename/,
    ],
  ];
  for (const [fileReferences, pattern] of problems) {
    const problem = hostSettingsProblem({ ...defaults, fileReferences });
    assert.match(problem ?? "", pattern);
  }
});

test("the patch validator accepts a sparse section and names a refused field", () => {
  assert.equal(settingsPatchProblem({ fileReferences: { maxResults: 5 } }), null);
  assert.equal(settingsPatchProblem({ fileReferences: {} }), null);
  assert.match(
    settingsPatchProblem({ fileReferences: { maxEntries: 0 } }) ?? "",
    /settings\.fileReferences\.maxEntries/,
  );
  assert.match(
    settingsPatchProblem({ fileReferences: { excludedDirectories: [""] } }) ?? "",
    /settings\.fileReferences\.excludedDirectories\[0\]/,
  );
});

test("the provider-title toggle defaults off, is a boolean, and merges sparsely", () => {
  const defaults = hostSettingsDefaults("mock-1");
  assert.equal(defaults.general.providerTitles, false);
  assert.equal(Value.Check(HostSettingsSchema, defaults), true);
  assert.equal(
    Value.Check(HostSettingsSchema, {
      ...defaults,
      general: { ...defaults.general, providerTitles: "on" },
    }),
    false,
  );
  assert.match(
    hostSettingsProblem({
      ...defaults,
      general: { ...defaults.general, providerTitles: "on" },
    }) ?? "",
    /settings\.general\.providerTitles must be a boolean/,
  );
  assert.equal(settingsPatchProblem({ general: { providerTitles: true } }), null);
  assert.equal(settingsPatchProblem({ general: {} }), null);
  assert.match(
    settingsPatchProblem({ general: { providerTitles: "yes" } }) ?? "",
    /settings\.general\.providerTitles must be a boolean/,
  );
});

test("the session-reference defaults are the shipped numbers, in the host defaults", () => {
  assert.deepEqual(DEFAULT_SESSION_REFERENCE_SETTINGS, {
    maxReferences: 3,
    candidateLimit: 50,
    referenceContextFraction: 0.2,
  });
  assert.deepEqual(
    hostSettingsDefaults("mock-1").sessionReferences,
    DEFAULT_SESSION_REFERENCE_SETTINGS,
  );
  assert.equal(Value.Check(HostSettingsSchema, hostSettingsDefaults("mock-1")), true);
  assert.equal(
    Value.Check(SessionReferenceSettingsSchema, DEFAULT_SESSION_REFERENCE_SETTINGS),
    true,
  );
});

test("the session-reference schema refuses an out-of-range value", () => {
  assert.equal(
    Value.Check(SessionReferenceSettingsSchema, {
      ...DEFAULT_SESSION_REFERENCE_SETTINGS,
      maxReferences: 0,
    }),
    false,
  );
  assert.equal(
    Value.Check(SessionReferenceSettingsSchema, {
      ...DEFAULT_SESSION_REFERENCE_SETTINGS,
      maxReferences: 4,
    }),
    false,
  );
  assert.equal(
    Value.Check(SessionReferenceSettingsSchema, {
      ...DEFAULT_SESSION_REFERENCE_SETTINGS,
      candidateLimit: 0,
    }),
    false,
  );
  assert.equal(
    Value.Check(SessionReferenceSettingsSchema, {
      ...DEFAULT_SESSION_REFERENCE_SETTINGS,
      referenceContextFraction: 1.1,
    }),
    false,
  );
});

test("the complete validator names each refused session-reference field", () => {
  const defaults = hostSettingsDefaults("mock-1");
  const problems: readonly (readonly [unknown, RegExp])[] = [
    [
      { ...defaults.sessionReferences, maxReferences: 0 },
      /settings\.sessionReferences\.maxReferences/,
    ],
    [
      { ...defaults.sessionReferences, maxReferences: 4 },
      /settings\.sessionReferences\.maxReferences/,
    ],
    [
      { ...defaults.sessionReferences, candidateLimit: 0 },
      /settings\.sessionReferences\.candidateLimit/,
    ],
    [
      { ...defaults.sessionReferences, referenceContextFraction: 1.1 },
      /settings\.sessionReferences\.referenceContextFraction/,
    ],
  ];
  for (const [sessionReferences, pattern] of problems) {
    const problem = hostSettingsProblem({ ...defaults, sessionReferences });
    assert.match(problem ?? "", pattern);
  }
});

test("the patch validator accepts a sparse section and names a refused field", () => {
  assert.equal(settingsPatchProblem({ sessionReferences: { maxReferences: 2 } }), null);
  assert.equal(settingsPatchProblem({ sessionReferences: {} }), null);
  assert.match(
    settingsPatchProblem({ sessionReferences: { maxReferences: 0 } }) ?? "",
    /settings\.sessionReferences\.maxReferences/,
  );
  assert.match(
    settingsPatchProblem({ sessionReferences: { candidateLimit: 0 } }) ?? "",
    /settings\.sessionReferences\.candidateLimit/,
  );
  assert.match(
    settingsPatchProblem({ sessionReferences: { referenceContextFraction: 2 } }) ?? "",
    /settings\.sessionReferences\.referenceContextFraction/,
  );
});

/** One complete new-shape LSP entry. */
const VTSLS = {
  command: "vtsls",
  extensionToLanguage: { ".ts": "typescript" },
};

test("the LSP normaliser treats an absent or empty section as no server", () => {
  assert.deepEqual(normalizeLspSection(undefined), { settings: {} });
  assert.deepEqual(normalizeLspSection({}), { settings: {} });
  assert.deepEqual(normalizeLspSection({ servers: {} }), { settings: {} });
  assert.deepEqual(normalizeLspSection({ vtsls: undefined }), { settings: {} });
});

test("the LSP normaliser migrates one legacy entry and names its id once", () => {
  assert.deepEqual(normalizeLspSection({ servers: { typescript: VTSLS } }), {
    settings: { vtsls: VTSLS },
    notice: { field: "lsp.servers", honouredId: "typescript" },
  });
});

test("the LSP normaliser refuses two legacy entries, naming the field and every id", () => {
  const result = normalizeLspSection({ servers: { typescript: VTSLS, python: VTSLS } });
  assert.ok("problem" in result, "expected a problem");
  assert.match(result.problem, /settings\.lsp\.servers/);
  assert.match(result.problem, /typescript/);
  assert.match(result.problem, /python/);
});

test("the LSP normaliser refuses both keys, naming settings.lsp", () => {
  const result = normalizeLspSection({ servers: { typescript: VTSLS }, vtsls: VTSLS });
  assert.ok("problem" in result, "expected a problem");
  assert.match(result.problem, /settings\.lsp\b/);
  assert.match(result.problem, /servers/);
  assert.match(result.problem, /vtsls/);
});

test("the LSP normaliser reports a malformed entry at settings.lsp.vtsls.<field>", () => {
  const malformed = normalizeLspSection({ vtsls: { command: "vtsls", extensionToLanguage: {} } });
  assert.ok("problem" in malformed, "expected a problem");
  assert.match(malformed.problem, /settings\.lsp\.vtsls\.extensionToLanguage/);
  // The same path applies to a migrated legacy entry, so the reader sees the new field.
  const legacy = normalizeLspSection({ servers: { typescript: { command: 42 } } });
  assert.ok("problem" in legacy, "expected a problem");
  assert.match(legacy.problem, /settings\.lsp\.vtsls\.command/);
});

test("hostSettingsProblem validates the normalised section and accepts lsp: {}", () => {
  const defaults = hostSettingsDefaults("test/model");
  assert.equal(hostSettingsProblem(defaults), null);
  assert.equal(hostSettingsProblem({ ...defaults, lsp: {} }), null);
  assert.equal(hostSettingsProblem({ ...defaults, lsp: { vtsls: VTSLS } }), null);
  assert.match(
    hostSettingsProblem({ ...defaults, lsp: { vtsls: { ...VTSLS, command: "" } } }) ?? "",
    /settings\.lsp\.vtsls\.command/,
  );
  // The validator never issues a legacy verdict: it reads only the new shape.
  assert.equal(hostSettingsProblem({ ...defaults, lsp: {} }), null);
});

test("the settings schema accepts a section with no server and one with vtsls", () => {
  const defaults = hostSettingsDefaults("test/model");
  const check = (lsp: unknown): boolean =>
    Value.Check(HostSettingsSchema, { ...defaults, lsp } as typeof defaults);
  assert.equal(check({}), true);
  assert.equal(check({ vtsls: VTSLS }), true);
});

test("the patch accepts vtsls and refuses the legacy servers map", () => {
  assert.equal(settingsPatchProblem({ lsp: {} }), null);
  assert.equal(settingsPatchProblem({ lsp: { vtsls: VTSLS } }), null);
  const refused = settingsPatchProblem({ lsp: { servers: { typescript: VTSLS } } });
  assert.match(refused ?? "", /settings\.lsp\.servers/);
  assert.match(refused ?? "", /vtsls/);
  assert.match(
    settingsPatchProblem({ lsp: { vtsls: { ...VTSLS, killGraceMs: 0 } } }) ?? "",
    /settings\.lsp\.vtsls\.killGraceMs/,
  );
});
