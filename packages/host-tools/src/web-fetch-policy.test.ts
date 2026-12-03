import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertPublicDestination,
  classifyContentType,
  decoderForCharset,
  fetchHostname,
  isBlockedAddress,
  isBlockedHostname,
  parseFetchUrl,
  WebFetchError,
  WEB_FETCH_MAX_URL_LENGTH,
} from "./web-fetch-policy.js";

test("accepts only bounded HTTP(S) URLs without credentials", () => {
  assert.equal(parseFetchUrl("https://example.com/a?b=c").hostname, "example.com");
  assert.equal(parseFetchUrl("http://example.com:8080/").port, "8080");
  assert.throws(
    () => parseFetchUrl("ftp://example.com/"),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_INVALID_URL",
  );
  assert.throws(
    () => parseFetchUrl("not a url"),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_INVALID_URL",
  );
  assert.throws(
    () => parseFetchUrl("https://user:pass@example.com/"),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_BLOCKED_URL",
  );
  const tooLong = `https://example.com/${"a".repeat(WEB_FETCH_MAX_URL_LENGTH)}`;
  assert.throws(
    () => parseFetchUrl(tooLong),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_INVALID_URL",
  );
});

test("normalizes the hostname DNS receives", () => {
  assert.equal(fetchHostname(new URL("http://[::1]:8080/")), "::1");
  assert.equal(fetchHostname(new URL("https://example.com./")), "example.com");
});

test("blocks local and metadata hostnames before DNS", () => {
  for (const name of [
    "localhost",
    "localhost.",
    "app.localhost",
    "metadata.google.internal",
    "metadata.goog",
    "instance-data",
    "instance-data.ec2.internal",
    "127.0.0.1",
    "::1",
  ]) {
    assert.equal(isBlockedHostname(name), true, name);
  }
  for (const name of ["example.com", "docs.example.com", "8.8.8.8", "2606:4700:4700::1111"]) {
    assert.equal(isBlockedHostname(name), false, name);
  }
});

test("the address blocklist covers private, loopback, link-local, metadata and reserved ranges", () => {
  const blocked = [
    "0.0.0.0",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.100.100.200",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "169.254.170.2",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.1",
    "192.0.2.1",
    "192.168.0.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::7f00:1",
    "64:ff9b::a9fe:a9fe",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "2001::1",
    "2002:7f00:1::",
  ];
  for (const address of blocked) assert.equal(isBlockedAddress(address), true, address);
  for (const address of [
    "8.8.8.8",
    "1.1.1.1",
    "93.184.216.34",
    "2606:4700:4700::1111",
    "2a00:1450:4001:80f::200e",
    "::ffff:8.8.8.8",
    "64:ff9b::808:808",
  ]) {
    assert.equal(isBlockedAddress(address), false, address);
  }
  // The parser refuses anything it cannot represent.
  assert.equal(isBlockedAddress("not-an-address"), true);
  assert.equal(isBlockedAddress("999.1.1.1"), true);
});

test("refuses a destination when any resolved address is non-public", async () => {
  const url = new URL("https://example.com/");
  await assertPublicDestination(url, async () => ["93.184.216.34", "2606:4700::1"]);
  await assert.rejects(
    assertPublicDestination(url, async () => ["93.184.216.34", "10.0.0.1"]),
    (error: unknown) =>
      error instanceof WebFetchError && error.code === "WEB_FETCH_BLOCKED_ADDRESS",
  );
  await assert.rejects(
    assertPublicDestination(url, async () => []),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_RESOLVE_FAILED",
  );
  await assert.rejects(
    assertPublicDestination(url, async () => {
      throw new Error("NXDOMAIN");
    }),
    (error: unknown) => error instanceof WebFetchError && error.code === "WEB_FETCH_RESOLVE_FAILED",
  );
  // A literal address does not consult the resolver.
  let called = false;
  await assert.rejects(
    assertPublicDestination(new URL("http://127.0.0.1/"), async () => {
      called = true;
      return ["93.184.216.34"];
    }),
    (error: unknown) =>
      error instanceof WebFetchError && error.code === "WEB_FETCH_BLOCKED_ADDRESS",
  );
  assert.equal(called, false);
});

test("classifies decodable text and refuses binary media", () => {
  assert.equal(classifyContentType("text/html; charset=utf-8"), "html");
  assert.equal(classifyContentType("application/xhtml+xml"), "html");
  assert.equal(classifyContentType("text/plain"), "text");
  assert.equal(classifyContentType("application/json; charset=utf-8"), "text");
  assert.equal(classifyContentType("application/rss+xml"), "text");
  assert.equal(classifyContentType("image/png"), undefined);
  assert.equal(classifyContentType("application/pdf"), undefined);
  assert.equal(classifyContentType(null), undefined);
});

test("decodes the declared charset and refuses an unknown one", () => {
  const decoder = decoderForCharset("text/plain; charset=utf-8");
  assert.equal(decoder.decode(new TextEncoder().encode("hello")), "hello");
  assert.equal(decoderForCharset("text/plain").encoding, "utf-8");
  assert.throws(
    () => decoderForCharset("text/plain; charset=not-a-charset"),
    (error: unknown) =>
      error instanceof WebFetchError && error.code === "WEB_FETCH_UNSUPPORTED_CONTENT_TYPE",
  );
});
