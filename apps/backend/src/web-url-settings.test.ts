import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_WEB_URL,
  DEV_WEB_URL,
  resolveWebUrl,
  webUrlFromEnvironment,
} from "./web-url-settings.js";

test("the Web GUI URL is unset by default", () => {
  assert.equal(webUrlFromEnvironment({}), undefined);
  assert.equal(webUrlFromEnvironment({ DURABLE_AGENTS_WEB_URL: "   " }), undefined);
  assert.equal(DEFAULT_WEB_URL, "http://127.0.0.1:3000");
});

test("the run mode names the page origin when nothing configures one", () => {
  assert.equal(resolveWebUrl({}), DEFAULT_WEB_URL);
  assert.equal(resolveWebUrl({ DURABLE_AGENTS_DEV: "1" }), DEV_WEB_URL);
  assert.equal(DEV_WEB_URL, "http://localhost:5173");
  // A connection is not an input: the same run mode resolves the same origin every time.
  assert.equal(
    resolveWebUrl({ DURABLE_AGENTS_DEV: "1" }),
    resolveWebUrl({ DURABLE_AGENTS_DEV: "1" }),
  );
});

test("the configured origin wins over the run mode's", () => {
  assert.equal(
    resolveWebUrl({
      DURABLE_AGENTS_DEV: "1",
      DURABLE_AGENTS_WEB_URL: "https://gui.test:4100",
    }),
    "https://gui.test:4100",
  );
});

test("the Web GUI URL accepts an absolute http(s) override", () => {
  assert.equal(
    webUrlFromEnvironment({ DURABLE_AGENTS_WEB_URL: " http://127.0.0.1:4173 " }),
    "http://127.0.0.1:4173",
  );
  assert.equal(
    webUrlFromEnvironment({ DURABLE_AGENTS_WEB_URL: "https://gui.test:4100/app" }),
    "https://gui.test:4100/app",
  );
});

test("the Web GUI URL rejects a malformed or non-http(s) value", () => {
  assert.throws(
    () => webUrlFromEnvironment({ DURABLE_AGENTS_WEB_URL: "not a url" }),
    /must be an absolute http\(s\) URL/,
  );
  assert.throws(
    () => webUrlFromEnvironment({ DURABLE_AGENTS_WEB_URL: "file:///tmp/page" }),
    /must be an absolute http\(s\) URL/,
  );
});
