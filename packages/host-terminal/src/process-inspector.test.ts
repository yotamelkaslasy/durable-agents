/**
 * Process-inspector tests: the injectable boundary lets every Linux /proc tier, the macOS
 * ps table, snapshot completeness, and signal fencing run deterministically.
 *
 * Ported from upstream packages/subprocess/subprocess-local/tests/process-inspector.spec.ts
 * minus the Windows inspector cases (Windows
 * is out of scope for this host) and with the platform-construction case asserting the
 * local throw instead.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createProcessInspector,
  linuxProcessGroupHasLiveMembers,
  parseProcStat,
} from "./process-inspector.js";
import type { ProcessInspectorInternals } from "./process-inspector.js";

function stat(
  pid: number,
  pgrp: number,
  session: number,
  tpgid: number,
  started: string,
  parentPid = 1,
  state = "S",
  ttyDevice = 99,
): string {
  const rest = [
    state,
    String(parentPid),
    String(pgrp),
    String(session),
    String(ttyDevice),
    String(tpgid),
  ];
  while (rest.length < 19) rest.push("0");
  rest.push(started);
  return String(pid) + " (command with space) " + rest.join(" ");
}

function syscall(number: number, ...args: number[]): string {
  const six = [...args];
  while (six.length < 6) six.push(0);
  return (
    String(number) +
    " " +
    six
      .slice(0, 6)
      .map((value) => "0x" + value.toString(16))
      .join(" ")
  );
}

function fakeInternals() {
  const files = new Map<string, string>();
  const dirs = new Map<string, string[]>();
  const links = new Map<string, string>();
  const devices = new Map<string, { character: boolean; rdev: number }>();
  const memories = new Map<string, Buffer>();
  const fds = new Map<number, string>();
  const kills: Array<[number, NodeJS.Signals]> = [];
  let nextFd = 10;
  let ps = "";
  let tpgid = "0";
  const internals: ProcessInspectorInternals = {
    readFile(path) {
      const value = files.get(path);
      if (value === undefined) throw new Error("missing " + path);
      return value;
    },
    readDir(path) {
      const value = dirs.get(path);
      if (value === undefined) throw new Error("missing " + path);
      return value;
    },
    readLink(path) {
      const value = links.get(path);
      if (value === undefined) throw new Error("missing " + path);
      return value;
    },
    stat(path) {
      const value = devices.get(path);
      if (value === undefined) throw new Error("missing " + path);
      return { rdev: value.rdev, isCharacterDevice: () => value.character };
    },
    open(path) {
      if (!memories.has(path)) throw new Error("missing " + path);
      const fd = nextFd++;
      fds.set(fd, path);
      return fd;
    },
    read(fd, buffer, length, position) {
      const path = fds.get(fd);
      if (path === undefined) throw new Error("bad fd");
      const source = memories.get(path);
      if (source === undefined) throw new Error("missing memory");
      return source.copy(buffer, 0, position, Math.min(source.length, position + length));
    },
    close(fd) {
      fds.delete(fd);
    },
    exec(_file, args) {
      if (args.includes("tpgid=")) return tpgid;
      return ps;
    },
    kill(pid, signal) {
      kills.push([pid, signal]);
    },
  };
  return {
    internals,
    files,
    dirs,
    links,
    devices,
    memories,
    kills,
    setPs(value: string) {
      ps = value;
    },
    setTpgid(value: string) {
      tpgid = value;
    },
  };
}

test("refuses to publish an empty snapshot when /proc enumeration fails", () => {
  for (const code of ["EACCES", "EMFILE"]) {
    const fake = fakeInternals();
    const readDir = fake.internals.readDir.bind(fake.internals);
    fake.internals.readDir = () => {
      throw Object.assign(new Error("Enumeration failed"), { code });
    };
    const inspector = createProcessInspector("linux", "x64", fake.internals);
    assert.throws(
      () => inspector.snapshot(),
      /cannot inspect processes, \/proc directory is unreadable/,
    );
    fake.internals.readDir = readDir;
    fake.dirs.set("/proc", ["10"]);
    fake.files.set("/proc/10/stat", stat(10, 10, 10, 10, "500"));
    assert.equal(inspector.snapshot().complete, true);
    assert.deepEqual(inspector.snapshot().tree(10), [{ pid: 10, started: "500" }]);
  }
});

test("marks a snapshot incomplete when a listed stat is unreadable", () => {
  const fake = fakeInternals();
  fake.dirs.set("/proc", ["10", "11"]);
  fake.files.set("/proc/10/stat", stat(10, 10, 10, 10, "500"));
  const observed = createProcessInspector("linux", "x64", fake.internals).snapshot();
  assert.equal(observed.complete, false);
  assert.deepEqual(observed.tree(10), [{ pid: 10, started: "500" }]);
});

test("makes no stdin-wait claim when process or task directories cannot be enumerated", () => {
  const fake = fakeInternals();
  fake.files.set("/proc/10/stat", stat(10, 10, 10, 10, "500"));
  fake.links.set("/proc/10/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/10/fd/0", { character: true, rdev: 99 });
  const inspector = createProcessInspector("linux", "x64", fake.internals);
  assert.equal(inspector.isStdinWaiting(10, 10), false);
  fake.dirs.set("/proc", ["10"]);
  assert.equal(inspector.isStdinWaiting(10, 10), false);
});

test("treats zombie-only process groups as quiescent and fails closed when unobservable", () => {
  const fake = fakeInternals();
  assert.equal(linuxProcessGroupHasLiveMembers(77, fake.internals), undefined);

  fake.dirs.set("/proc", ["self", "10", "11", "12"]);
  fake.files.set("/proc/10/stat", stat(10, 77, 10, -1, "500", 1, "Z"));
  fake.files.set("/proc/11/stat", stat(11, 77, 10, -1, "501", 1, "X"));
  fake.files.set("/proc/12/stat", stat(12, 88, 12, -1, "502"));
  assert.equal(linuxProcessGroupHasLiveMembers(77, fake.internals), false);
  assert.equal(linuxProcessGroupHasLiveMembers(99, fake.internals), undefined);

  fake.files.set("/proc/11/stat", stat(11, 77, 10, -1, "501"));
  assert.equal(linuxProcessGroupHasLiveMembers(77, fake.internals), true);
});

test("parses stat safely, captures only the rooted process tree, and signals identities", () => {
  assert.equal(parseProcStat("bad"), undefined);
  assert.equal(parseProcStat("1 () "), undefined);
  assert.equal(parseProcStat("1 () S"), undefined);
  assert.equal(parseProcStat(stat(10, 20, 30, 40, "500", 1, "SS")), undefined);
  assert.deepEqual(parseProcStat(stat(10, 20, 30, 40, "500")), {
    pid: 10,
    parentPid: 1,
    pgrp: 20,
    session: 30,
    state: "S",
    ttyDevice: 99,
    tpgid: 40,
    started: "500",
  });

  const fake = fakeInternals();
  fake.dirs.set("/proc", ["x", "10", "11", "12", "13", "14"]);
  fake.files.set("/proc/10/stat", stat(10, 20, 30, 40, "500"));
  fake.files.set("/proc/11/stat", stat(11, 21, 30, -1, "501"));
  fake.files.set("/proc/12/stat", stat(12, 22, 30, -1, "502", 10));
  fake.files.set("/proc/13/stat", stat(13, 23, 30, -1, "503", 12));
  const inspector = createProcessInspector("linux", "x64", fake.internals);
  assert.equal(inspector.foregroundPgid(10), 40);
  assert.equal(inspector.foregroundPgid(11), undefined);
  assert.equal(inspector.foregroundPgid(99), undefined);
  const observed = inspector.snapshot();
  assert.deepEqual(observed.tree(10), [
    { pid: 13, started: "503" },
    { pid: 12, started: "502" },
    { pid: 10, started: "500" },
  ]);
  assert.deepEqual(observed.tree(99), []);
  assert.deepEqual(observed.session(30), [
    { pid: 10, started: "500" },
    { pid: 11, started: "501" },
    { pid: 12, started: "502" },
    { pid: 13, started: "503" },
  ]);
  assert.deepEqual(observed.session(99), []);
  assert.equal(observed.alive({ pid: 10, started: "500" }), true);
  assert.equal(observed.alive({ pid: 10, started: "old" }), false);
  assert.equal(observed.alive({ pid: 99, started: "500" }), false);
  inspector.signalGroup(40, "SIGINT");
  inspector.signalProcess({ pid: 10, started: "500" }, "SIGTERM");
  inspector.signalProcess({ pid: 10, started: "old" }, "SIGKILL");
  assert.deepEqual(fake.kills, [
    [-40, "SIGINT"],
    [10, "SIGTERM"],
  ]);
  fake.files.set("/proc/10/stat", stat(10, 20, 30, 40, "500", 1, "Z"));
  // A zombie is present in the table but never signallable; both the batch view and the
  // signal fence report it quiescent once the state changes.
  assert.equal(inspector.snapshot().alive({ pid: 10, started: "500" }), false);
  assert.equal(inspector.isAlive({ pid: 10, started: "500" }), false);
  inspector.signalProcess({ pid: 10, started: "500" }, "SIGKILL");
  assert.deepEqual(fake.kills, [
    [-40, "SIGINT"],
    [10, "SIGTERM"],
  ]);
});

test("detects supported kernel ABI waits across non-leader threads", () => {
  const fake = fakeInternals();
  fake.dirs.set("/proc", ["100", "101"]);
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1"));
  fake.files.set("/proc/101/stat", stat(101, 77, 100, 77, "2"));
  fake.dirs.set("/proc/100/task", ["100"]);
  fake.dirs.set("/proc/101/task", ["101", "102"]);
  fake.links.set("/proc/100/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/100/fd/0", { character: true, rdev: 99 });
  fake.links.set("/proc/101/task/102/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/101/task/102/fd/0", { character: true, rdev: 99 });
  const inspector = createProcessInspector("linux", "x64", fake.internals);

  fake.files.set("/proc/100/task/100/syscall", "running");
  fake.files.set("/proc/101/task/101/syscall", "-1 0x0");
  fake.files.set("/proc/101/task/102/syscall", syscall(0, 0));
  assert.equal(inspector.isStdinWaiting(77, 100), true);
  // x64's read is 0; arm64's read is 63. The cross-ABI table still recognizes it.
  fake.files.set("/proc/101/task/102/syscall", syscall(63, 0));
  assert.equal(inspector.isStdinWaiting(77, 100), true);

  // A terminal read can arrive as splice(fd_in, NULL, fd_out, NULL, len, 0);
  // coreutils 9.11's cat uses it. Only fd_in decides that the terminal waits.
  fake.files.set("/proc/101/task/102/syscall", syscall(275, 0, 0, 4, 0, 0x2000, 0));
  assert.equal(inspector.isStdinWaiting(77, 100), true);
  // arm64's splice is 76; the cross-ABI table recognizes it too.
  fake.files.set("/proc/101/task/102/syscall", syscall(76, 0, 0, 4, 0, 0x2000, 0));
  assert.equal(inspector.isStdinWaiting(77, 100), true);
  // A splice from a non-stdin fd is not a terminal read.
  fake.files.set("/proc/101/task/102/syscall", syscall(275, 3, 0, 4, 0, 0x2000, 0));
  assert.equal(inspector.isStdinWaiting(77, 100), false);

  fake.files.set("/proc/101/task/102/syscall", syscall(270, 1, 0x10));
  const fdSet = Buffer.alloc(0x11);
  fdSet[0x10] = 1;
  fake.memories.set("/proc/101/mem", fdSet);
  assert.equal(inspector.isStdinWaiting(77, 100), true);

  const poll = Buffer.alloc(8);
  poll.writeInt32LE(0, 0);
  poll.writeInt16LE(1, 4);
  fake.files.set("/proc/101/task/102/syscall", syscall(7, 0x20, 1));
  fake.memories.set("/proc/101/mem", Buffer.concat([Buffer.alloc(0x20), poll]));
  assert.equal(inspector.isStdinWaiting(77, 100), true);

  fake.files.set("/proc/101/task/102/syscall", syscall(232, 5, 0, 1));
  fake.files.set("/proc/101/task/102/fdinfo/5", "pos: 0\ntfd: 0 events: 19\n");
  assert.equal(inspector.isStdinWaiting(77, 100), true);
});

test("uses the waiting thread fd table and recognizes the controlling-terminal alias", () => {
  const fake = fakeInternals();
  fake.dirs.set("/proc", ["100"]);
  fake.files.set("/proc/99/stat", stat(99, 99, 99, 77, "0"));
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1"));
  fake.dirs.set("/proc/100/task", ["100"]);
  fake.files.set("/proc/100/task/100/syscall", syscall(0, 0));
  fake.links.set("/proc/99/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/99/fd/0", { character: true, rdev: 99 });
  fake.links.set("/proc/100/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/100/fd/0", { character: true, rdev: 99 });
  fake.links.set("/proc/100/task/100/fd/0", "pipe:[123]");
  fake.devices.set("/proc/100/task/100/fd/0", { character: false, rdev: 0 });
  const inspector = createProcessInspector("linux", "x64", fake.internals);

  assert.equal(inspector.isStdinWaiting(77, 99), false);
  fake.links.delete("/proc/100/task/100/fd/0");
  assert.equal(inspector.isStdinWaiting(77, 99), false);
  fake.links.set("/proc/100/task/100/fd/0", "/dev/tty");
  assert.equal(inspector.isStdinWaiting(77, 99), true);
  fake.links.set("/proc/100/task/100/fd/0", "/dev/pts/2");
  fake.devices.set("/proc/100/task/100/fd/0", { character: true, rdev: 100 });
  assert.equal(inspector.isStdinWaiting(77, 99), false);
});

test("fails closed on unsupported, malformed, unreadable, or non-stdin waits", () => {
  const fake = fakeInternals();
  fake.dirs.set("/proc", ["100"]);
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1"));
  fake.dirs.set("/proc/100/task", ["100"]);
  fake.links.set("/proc/100/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/100/fd/0", { character: true, rdev: 99 });
  fake.links.set("/proc/100/task/100/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/100/task/100/fd/0", { character: true, rdev: 99 });
  fake.files.set("/proc/100/task/100/syscall", syscall(0, 2));
  assert.equal(
    createProcessInspector("linux", "mips", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );

  fake.files.set("/proc/100/task/100/syscall", syscall(270, 1, 0));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.files.set("/proc/100/task/100/syscall", syscall(7, 0, 0));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.files.set("/proc/100/task/100/syscall", syscall(7, 0, 1));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.files.set("/proc/100/task/100/syscall", syscall(7, 0x20, 1));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.files.set("/proc/100/task/100/syscall", syscall(232, 9, 0, 1));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.files.set("/proc/100/task/100/syscall", syscall(999));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );

  fake.files.set("/proc/100/task/100/syscall", "not-a-number 0x0");
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.dirs.delete("/proc/100/task");
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
  fake.dirs.set("/proc", ["100", "200"]);
  fake.files.set("/proc/200/stat", stat(200, 88, 200, 88, "2"));
  assert.equal(
    createProcessInspector("linux", "x64", fake.internals).isStdinWaiting(77, 100),
    false,
  );
});

test("contains unreadable syscall, memory, and fdinfo boundaries", () => {
  const fake = fakeInternals();
  fake.dirs.set("/proc", ["100"]);
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1"));
  fake.dirs.set("/proc/100/task", ["100"]);
  const inspector = createProcessInspector("linux", "x64", fake.internals);
  fake.files.delete("/proc/100/stat");
  assert.equal(inspector.isStdinWaiting(77, 100), false);
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1", 1, "S", 0));
  assert.equal(inspector.isStdinWaiting(77, 100), false);
  fake.files.set("/proc/100/stat", stat(100, 77, 100, 77, "1"));
  assert.equal(inspector.isStdinWaiting(77, 100), false);
  fake.links.set("/proc/100/fd/0", "/dev/pts/1");
  assert.equal(inspector.isStdinWaiting(77, 100), false);
  fake.devices.set("/proc/100/fd/0", { character: true, rdev: 99 });
  fake.links.set("/proc/100/task/100/fd/0", "/dev/pts/1");
  fake.devices.set("/proc/100/task/100/fd/0", { character: true, rdev: 99 });
  assert.equal(inspector.isStdinWaiting(77, 100), false);

  fake.files.set("/proc/100/task/100/syscall", syscall(270, 1, 0x10));
  assert.equal(inspector.isStdinWaiting(77, 100), false);
  fake.files.set("/proc/100/task/100/syscall", syscall(232, 5, 0, 1));
  assert.equal(inspector.isStdinWaiting(77, 100), false);

  const noStdinPoll = Buffer.alloc(0x28);
  noStdinPoll.writeInt32LE(2, 0x20);
  noStdinPoll.writeInt16LE(1, 0x24);
  fake.memories.set("/proc/100/mem", noStdinPoll);
  fake.files.set("/proc/100/task/100/syscall", syscall(7, 0x20, 1));
  assert.equal(inspector.isStdinWaiting(77, 100), false);
});

test("reads the macOS ps table, its tpgid, and identity-fences signals", () => {
  const fake = fakeInternals();
  fake.setTpgid("55\n");
  fake.setPs(
    " 10 1 Mon Jul 21 10:00:00 2026\n" +
      " 11 10 Mon Jul 21 10:00:01 2026\n" +
      " 12 11 Mon Jul 21 10:00:02 2026\n" +
      " 13 99 Mon Jul 21 10:00:03 2026\n" +
      "malformed\n",
  );
  const inspector = createProcessInspector("darwin", "arm64", fake.internals);
  assert.equal(inspector.foregroundPgid(10), 55);
  assert.equal(inspector.isStdinWaiting(55, 10), false);
  const observed = inspector.snapshot();
  assert.equal(observed.complete, false);
  assert.deepEqual(observed.tree(10), [
    { pid: 12, started: "Mon Jul 21 10:00:02 2026" },
    { pid: 11, started: "Mon Jul 21 10:00:01 2026" },
    { pid: 10, started: "Mon Jul 21 10:00:00 2026" },
  ]);
  assert.deepEqual(observed.tree(99), []);
  assert.deepEqual(observed.session(10), []);
  assert.equal(observed.alive({ pid: 11, started: "Mon Jul 21 10:00:01 2026" }), true);
  assert.equal(observed.alive({ pid: 11, started: "missing" }), false);
  assert.equal(inspector.isAlive({ pid: 12, started: "Mon Jul 21 10:00:02 2026" }), true);
  assert.equal(inspector.isAlive({ pid: 12, started: "missing" }), false);
  inspector.signalGroup(55, "SIGTSTP");
  inspector.signalProcess({ pid: 11, started: "Mon Jul 21 10:00:01 2026" }, "SIGKILL");
  inspector.signalProcess({ pid: 12, started: "missing" }, "SIGTERM");
  assert.deepEqual(fake.kills, [
    [-55, "SIGTSTP"],
    [11, "SIGKILL"],
  ]);

  fake.setPs(" 10 11 Mon Jul 21 10:00:00 2026\n 11 10 Mon Jul 21 10:00:01 2026\n");
  assert.deepEqual(inspector.snapshot().tree(10), [
    { pid: 11, started: "Mon Jul 21 10:00:01 2026" },
    { pid: 10, started: "Mon Jul 21 10:00:00 2026" },
  ]);
});

test("re-reads the macOS process table before signalling instead of trusting an observation", () => {
  const fake = fakeInternals();
  fake.setPs(" 11 10 Mon Jul 21 10:00:01 2026\n");
  const inspector = createProcessInspector("darwin", "arm64", fake.internals);
  inspector.snapshot();
  // The member exits after that observation; a recycled pid would otherwise inherit the
  // observed identity and take the signal meant for the original.
  fake.setPs("");

  inspector.signalProcess({ pid: 11, started: "Mon Jul 21 10:00:01 2026" }, "SIGKILL");

  assert.deepEqual(fake.kills, []);
});

test("returns undefined for missing or invalid macOS foreground groups", () => {
  const fake = fakeInternals();
  fake.setTpgid("-1");
  assert.equal(
    createProcessInspector("darwin", "arm64", fake.internals).foregroundPgid(1),
    undefined,
  );
  fake.setTpgid("55\n");
  assert.equal(createProcessInspector("darwin", "arm64", fake.internals).foregroundPgid(1), 55);
  fake.internals.exec = () => {
    throw new Error("gone");
  };
  assert.equal(
    createProcessInspector("darwin", "arm64", fake.internals).foregroundPgid(1),
    undefined,
  );
});

test("throws for an unavailable platform and names it", () => {
  const fake = fakeInternals();
  assert.throws(
    () => createProcessInspector("freebsd", "x64", fake.internals),
    /unsupported on platform freebsd/,
  );
  assert.throws(
    () => createProcessInspector("win32", "x64", fake.internals),
    /unsupported on platform win32/,
  );
});
