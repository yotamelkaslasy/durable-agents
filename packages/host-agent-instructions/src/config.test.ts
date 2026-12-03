import assert from "node:assert/strict";
import { test } from "node:test";
import {
  baselineIdentity,
  DEFAULT_INSTRUCTIONS_CONFIG,
  instructionsBudgetForWindow,
  instructionsConfigForWindow,
} from "./index.js";
import { testConfig } from "./testing.js";

test("defaults pin the single 65,536-byte budget, 1 MiB source cap, marker and candidates", () => {
  assert.deepEqual(DEFAULT_INSTRUCTIONS_CONFIG, {
    maxBytes: 65_536,
    maxSourceBytes: 1_048_576,
    projectRootMarkers: [".git"],
    instructionFileCandidates: ["AGENTS.md", "CLAUDE.md"],
    localInstructionFileCandidates: ["AGENTS.local.md", "CLAUDE.local.md"],
  });
});

test("the instruction budget scales with the window at the pinned clamps", () => {
  // 6% of the window at four bytes per token, clamped to 20,000-500,000 bytes.
  assert.equal(instructionsBudgetForWindow(200_000), 48_000);
  assert.equal(instructionsBudgetForWindow(1_000_000), 240_000);
  assert.equal(instructionsBudgetForWindow(16_000), 20_000);
  assert.equal(instructionsBudgetForWindow(10_000_000), 500_000);
  // An unknown or unusable window keeps the pinned default (or the caller's fallback).
  assert.equal(instructionsBudgetForWindow(undefined), 65_536);
  assert.equal(instructionsBudgetForWindow(0), 65_536);
  assert.equal(instructionsBudgetForWindow(Number.NaN), 65_536);
  assert.equal(instructionsBudgetForWindow(undefined, 30_000), 30_000);
});

test("a config copy takes the window budget without mutating the frozen default", () => {
  const scaled = instructionsConfigForWindow(DEFAULT_INSTRUCTIONS_CONFIG, 200_000);
  assert.notEqual(scaled, DEFAULT_INSTRUCTIONS_CONFIG);
  assert.equal(scaled.maxBytes, 48_000);
  assert.equal(DEFAULT_INSTRUCTIONS_CONFIG.maxBytes, 65_536);
  assert.equal(
    instructionsConfigForWindow(DEFAULT_INSTRUCTIONS_CONFIG, undefined),
    DEFAULT_INSTRUCTIONS_CONFIG,
    "an unknown window keeps the configured object",
  );
  assert.equal(
    instructionsConfigForWindow({ ...DEFAULT_INSTRUCTIONS_CONFIG, maxBytes: 30_000 }, undefined)
      .maxBytes,
    30_000,
    "an unknown window never overrides the operator's budget",
  );
  assert.equal(
    instructionsConfigForWindow({ ...DEFAULT_INSTRUCTIONS_CONFIG, maxBytes: 0 }, 200_000).maxBytes,
    0,
    "the window never turns a disabled budget back on",
  );
});

test("baselineIdentity is the pinned B1 JSON and encodes the project-root relation", () => {
  const identity = baselineIdentity(testConfig(), "/workspace/pkg", "/workspace");
  assert.deepEqual(JSON.parse(identity), {
    projectRoot: "..",
    projectRootMarkers: [".git"],
    maxBytes: 65_536,
    maxSourceBytes: 1_048_576,
    instructionFileCandidates: ["AGENTS.md", "CLAUDE.md"],
    localInstructionFileCandidates: ["AGENTS.local.md", "CLAUDE.local.md"],
  });
  assert.equal(baselineIdentity(testConfig(), "/workspace/pkg", "/workspace"), identity);
});

test("baselineIdentity changes with every discovery, precedence and budget field", () => {
  const base = baselineIdentity(testConfig(), "/workspace/pkg", "/workspace");
  const variants = [
    testConfig({ maxBytes: 32_768 }),
    testConfig({ maxSourceBytes: 512 }),
    testConfig({ projectRootMarkers: ["package.json"] }),
    testConfig({ instructionFileCandidates: ["AGENTS.md"] }),
    testConfig({ localInstructionFileCandidates: [] }),
  ];
  for (const variant of variants) {
    assert.notEqual(baselineIdentity(variant, "/workspace/pkg", "/workspace"), base);
  }
  assert.equal(
    baselineIdentity(testConfig(), "/workspace/pkg", "/workspace/pkg"),
    baselineIdentity(testConfig(), "/workspace/pkg", "/workspace/pkg"),
  );
  assert.notEqual(baselineIdentity(testConfig(), "/workspace/pkg", "/workspace/pkg"), base);
});

test("baselineIdentity normalizes invalid candidate and marker names before hashing", () => {
  const dirty = testConfig({
    projectRootMarkers: [".git", "../escape", "", "..", "nested/marker"],
    instructionFileCandidates: [
      "AGENTS.md",
      "CLAUDE.md",
      "../escape",
      "",
      "..",
      "nested/AGENTS.md",
    ],
    localInstructionFileCandidates: ["AGENTS.local.md"],
  });
  assert.equal(
    baselineIdentity(dirty, "/workspace", "/workspace"),
    baselineIdentity(
      testConfig({ localInstructionFileCandidates: ["AGENTS.local.md"] }),
      "/workspace",
      "/workspace",
    ),
  );
});
