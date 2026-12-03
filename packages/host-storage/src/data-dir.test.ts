import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { DATA_DIR_ENV, DATA_DIR_NAME } from "@durable-agents/contracts";
import { dataDir } from "./data-dir.js";

const home = "/home/tester";
const cwd = "/work/checkout";

test("the default data directory is the home directory", () => {
  assert.equal(dataDir({}, home, cwd), resolve(home, DATA_DIR_NAME));
});

test("an absolute override is used as given", () => {
  assert.equal(dataDir({ [DATA_DIR_ENV]: "/srv/durable" }, home, cwd), "/srv/durable");
});

test("a relative override resolves against the process directory", () => {
  assert.equal(dataDir({ [DATA_DIR_ENV]: "data" }, home, cwd), resolve(cwd, "data"));
});

test("an empty override falls back to the default", () => {
  assert.equal(dataDir({ [DATA_DIR_ENV]: "" }, home, cwd), resolve(home, DATA_DIR_NAME));
});
