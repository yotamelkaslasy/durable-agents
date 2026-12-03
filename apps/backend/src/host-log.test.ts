import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HOST_LOG_FILE_NAME, hostLog, hostLogPath, openHostLog, readHostLog } from "./host-log.js";
import { runLogsCli } from "./logs-cli.js";

const FIXED = (): Date => new Date("2026-11-09T09:00:00.000Z");

async function tempDirectory(): Promise<string> {
  return mkdtemp(join(tmpdir(), "da-log-"));
}

test("a forced failure leaves a readable line naming the typed code", async () => {
  const directory = await tempDirectory();
  try {
    const log = openHostLog({ directory, now: FIXED });
    const failure = Object.assign(new Error("the journal is unreadable"), {
      code: "SESSION_STORE_CORRUPT",
    });
    log.error("the host stopped", "SESSION_STORE_CORRUPT", failure);
    const text = await readFile(hostLogPath(directory), "utf8");
    assert.match(
      text,
      /^2026-11-09T09:00:00\.000Z ERROR \[SESSION_STORE_CORRUPT\] the host stopped: the journal is unreadable/u,
    );
    assert.equal(hostLog()?.path, hostLogPath(directory));
    log.close();
    assert.equal(hostLog(), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a secret-shaped value never reaches the file", async () => {
  const directory = await tempDirectory();
  try {
    const log = openHostLog({ directory, now: FIXED });
    const secret = "ghp_" + "A1b2C3d4E5f6G7h8I9j0";
    log.info(`provider said GITHUB_TOKEN=${secret}`);
    const text = await readFile(hostLogPath(directory), "utf8");
    assert.equal(text.includes(secret), false);
    // The key stays readable; only its value is masked.
    assert.match(text, /GITHUB_TOKEN=/u);
    log.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("rotation keeps the newest files and drops the oldest", async () => {
  const directory = await tempDirectory();
  try {
    const log = openHostLog({ directory, maxBytes: 180, maxFiles: 2, now: FIXED });
    for (let index = 0; index < 12; index += 1) log.info(`entry number ${index} with some text`);
    log.close();
    assert.equal(existsSync(hostLogPath(directory)), true);
    assert.equal(existsSync(`${hostLogPath(directory)}.1`), true);
    assert.equal(existsSync(`${hostLogPath(directory)}.2`), false);
    const current = await readFile(hostLogPath(directory), "utf8");
    assert.match(current, /entry number 11/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the tail reads by level and by count, newest rotation included", async () => {
  const directory = await tempDirectory();
  try {
    const log = openHostLog({ directory, maxBytes: 120, maxFiles: 3, now: FIXED });
    log.debug("quiet detail");
    log.info("ordinary progress");
    log.warn("a warning");
    log.error("a failure");
    log.close();
    const warnings = readHostLog({ directory, level: "warn" });
    assert.equal(
      warnings.some((line) => line.includes("quiet detail")),
      false,
    );
    assert.equal(
      warnings.some((line) => line.includes("ordinary progress")),
      false,
    );
    assert.equal(
      warnings.some((line) => line.includes("a warning")),
      true,
    );
    assert.equal(
      warnings.some((line) => line.includes("a failure")),
      true,
    );
    const newest = readHostLog({ directory, lines: 1 });
    assert.equal(newest.length, 1);
    assert.match(newest[0] ?? "", /a failure/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the logs verb filters, counts and refuses an unknown flag", async () => {
  const directory = await tempDirectory();
  try {
    const log = openHostLog({ directory, now: FIXED });
    log.info("first");
    log.error("second", "TYPED_CODE");
    log.close();
    let out = "";
    let err = "";
    const io = {
      write(text: string) {
        out += text;
      },
      writeError(text: string) {
        err += text;
      },
    };
    assert.equal(runLogsCli(["--level", "error"], io, { dataDirectory: directory }), 0);
    assert.match(out, /second/u);
    assert.equal(out.includes("first"), false);

    out = "";
    assert.equal(runLogsCli(["--lines", "1"], io, { dataDirectory: directory }), 0);
    assert.match(out, /second/u);
    assert.equal(out.includes("first"), false);

    assert.equal(runLogsCli(["--no-such-flag"], io, { dataDirectory: directory }), 2);
    assert.match(err, /unknown option "--no-such-flag"/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("an empty log says so instead of printing nothing", async () => {
  const directory = await tempDirectory();
  try {
    let out = "";
    const io = {
      write(text: string) {
        out += text;
      },
      writeError() {},
    };
    assert.equal(runLogsCli([], io, { dataDirectory: directory }), 0);
    assert.equal(out, "logs: no entries\n");
    assert.equal(existsSync(join(directory, "logs", HOST_LOG_FILE_NAME)), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
