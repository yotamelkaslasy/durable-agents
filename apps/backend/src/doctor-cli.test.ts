import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HOST_SETTINGS_VERSION, hostSettingsDefaults } from "@durable-agents/contracts";
import {
  DOCTOR_EXIT_OK,
  DOCTOR_EXIT_PROBLEMS,
  DOCTOR_EXIT_USAGE,
  runDoctorCli,
} from "./doctor-cli.js";

function capture(): {
  io: { write(text: string): void; writeError(text: string): void };
  out: string;
  err: string;
} {
  let out = "";
  let err = "";
  return {
    io: {
      write(text: string) {
        out += text;
      },
      writeError(text: string) {
        err += text;
      },
    },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

async function tempDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-doctor-"));
}

test("a healthy install prints a verdict and exits 0", async () => {
  const directory = await tempDirectory();
  try {
    const captureResult = capture();
    const code = await runDoctorCli(["--data-dir", directory], captureResult.io);
    assert.equal(code, DOCTOR_EXIT_OK);
    assert.match(captureResult.out, /doctor: data dir: /u);
    assert.match(captureResult.out, /doctor: settings: .*\(not created yet\)/u);
    assert.match(captureResult.out, /doctor: sessions: 0 served, 0 refused/u);
    assert.match(captureResult.out, /doctor: telemetry: .*\(not created yet\)/u);
    assert.match(captureResult.out, /doctor: healthy/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("one broken referent exits 1 and names the file and field", async () => {
  const directory = await tempDirectory();
  try {
    const defaults = hostSettingsDefaults("mock/model");
    await writeFile(
      join(directory, "settings.json"),
      JSON.stringify({
        version: HOST_SETTINGS_VERSION,
        ...defaults,
        compaction: { ...defaults.compaction, reserveTokens: -1 },
      }),
    );
    const captureResult = capture();
    const code = await runDoctorCli(["--data-dir", directory], captureResult.io);
    assert.equal(code, DOCTOR_EXIT_PROBLEMS);
    assert.match(captureResult.out, /doctor: problem: /u);
    assert.match(captureResult.out, /settings\.json/u);
    assert.match(captureResult.out, /settings\.compaction\.reserveTokens/u);
    assert.match(captureResult.out, /doctor: 1 problem found/u);
    assert.equal(captureResult.out.includes("doctor: healthy"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a refused journal is reported, naming its file", async () => {
  const directory = await tempDirectory();
  try {
    const sessionDirectory = join(directory, "sessions", "project-key", "session-abc");
    await mkdir(sessionDirectory, { recursive: true });
    await writeFile(join(sessionDirectory, "session.v1.jsonl"), "not a journal record\n");
    const captureResult = capture();
    const code = await runDoctorCli(["--data-dir", directory], captureResult.io);
    assert.equal(code, DOCTOR_EXIT_PROBLEMS);
    assert.match(captureResult.out, /session\.v1\.jsonl/u);
    assert.match(captureResult.out, /1 problem found|2 problems found/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an unknown flag exits 2 and names it", async () => {
  const captureResult = capture();
  const code = await runDoctorCli(["--fix"], captureResult.io);
  assert.equal(code, DOCTOR_EXIT_USAGE);
  assert.match(captureResult.err, /unknown option "--fix"/u);
});

test("help exits 0", async () => {
  const captureResult = capture();
  assert.equal(await runDoctorCli(["--help"], captureResult.io), DOCTOR_EXIT_OK);
  assert.match(captureResult.out, /Usage: pnpm doctor/u);
});
