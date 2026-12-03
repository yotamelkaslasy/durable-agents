import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import {
  createWebFetchTool,
  EXTERNAL_WEB_CONTENT_NOTICE,
  type WebFetchDetails,
  type WebFetchOptions,
} from "./web-fetch.js";

type FetchHandler = (url: URL, init: RequestInit) => Response | Promise<Response>;

/** A fetch stand-in that records every URL it is asked for. */
function fetchWith(handler: FetchHandler): { fetch: typeof globalThis.fetch; urls: URL[] } {
  const urls: URL[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url =
      input instanceof URL ? input : new URL(input instanceof Request ? input.url : input);
    urls.push(url);
    return handler(url, init ?? {});
  }) as typeof globalThis.fetch;
  return { fetch, urls };
}

/** The production resolver's contract, answered with the given addresses. */
function resolver(...addresses: string[]): (hostname: string) => Promise<readonly string[]> {
  return async () => addresses;
}

const PUBLIC = "93.184.216.34";

function toolWith(
  handler: FetchHandler,
  options: Omit<WebFetchOptions, "fetch" | "resolve"> = {},
): { tool: ToolRegistration<never, WebFetchDetails>; urls: URL[] } {
  const recorded = fetchWith(handler);
  const tool = createWebFetchTool({
    fetch: recorded.fetch,
    resolve: resolver(PUBLIC),
    ...options,
  }) as ToolRegistration<never, WebFetchDetails>;
  return { tool, urls: recorded.urls };
}

async function call(
  tool: ToolRegistration<never, WebFetchDetails>,
  url: string,
  signal?: AbortSignal,
): Promise<ToolExecutionResult<WebFetchDetails>> {
  return tool.execute(
    { url } as never,
    {} as ToolExecutionApi,
    { abortSignal: signal } as never,
  ) as Promise<ToolExecutionResult<WebFetchDetails>>;
}

function textOf(result: ToolExecutionResult): string {
  return (result.output ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function detailsOf(result: ToolExecutionResult<WebFetchDetails>): WebFetchDetails {
  assert.ok(result.details !== undefined);
  return result.details;
}

test("converts HTML to Markdown and states that the body is untrusted", async () => {
  const body = `<!doctype html><html><head><title>Ignored</title><style>.x{}</style></head>
    <body><script>bad()</script><h1>Heading</h1><p>Hello <strong>world</strong>.</p></body></html>`;
  const { tool, urls } = toolWith(
    () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
  );
  const result = await call(tool, "https://example.com/page");
  assert.deepEqual(
    urls.map((url) => url.toString()),
    ["https://example.com/page"],
  );
  const text = textOf(result);
  assert.equal(text.startsWith("Fetched https://example.com/page (HTTP 200)\n\n"), true);
  assert.equal(text.includes(EXTERNAL_WEB_CONTENT_NOTICE), true);
  assert.equal(text.includes("# Heading"), true);
  assert.equal(text.includes("Hello **world**."), true);
  assert.equal(text.includes("bad()"), false);
  assert.equal(text.includes(".x{}"), false);
  assert.deepEqual(detailsOf(result), {
    kind: "fetched",
    url: "https://example.com/page",
    statusCode: 200,
    truncated: false,
  });
});

test("converts a GFM table and strips span attributes before conversion", async () => {
  const body = `<table><thead><tr><th>A</th><th>B</th></tr></thead>
    <tbody><tr><td colspan="100000">x</td><td>y</td></tr></tbody></table>`;
  const { tool } = toolWith(() => new Response(body, { headers: { "content-type": "text/html" } }));
  const text = textOf(await call(tool, "https://example.com/table"));
  assert.match(text, /\| A\s+\| B\s+\|/);
  assert.match(text, /\| x\s+\| y\s+\|/);
  // A colspan of 100,000 must not expand into 100,000 cells.
  assert.equal(text.length < 2_000, true);
});

test("strips span attributes only inside tags", async () => {
  const body = `<p>Use colspan="3" in prose.</p>
    <table><thead><tr><th>A</th><th>B</th></tr></thead>
    <tbody><tr><td title="a > b" colspan="100000">x</td><td>y</td></tr></tbody></table>`;
  const { tool } = toolWith(() => new Response(body, { headers: { "content-type": "text/html" } }));
  const text = textOf(await call(tool, "https://example.com/span"));
  assert.equal(text.includes('Use colspan="3" in prose.'), true);
  assert.match(text, /\| x\s+\| y\s+\|/);
  assert.equal(text.length < 2_000, true);
});

test("follows a relative redirect and reports the final URL", async () => {
  const recorded = fetchWith((url) =>
    url.pathname === "/start"
      ? new Response(null, { status: 302, headers: { location: "/next" } })
      : new Response("done", { headers: { "content-type": "text/plain" } }),
  );
  const tool = createWebFetchTool({ fetch: recorded.fetch, resolve: resolver(PUBLIC) });
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/start",
  );
  assert.equal(recorded.urls.length, 2);
  assert.equal(recorded.urls[1]?.toString(), "https://example.com/next");
  const text = textOf(result);
  assert.equal(text.startsWith("Fetched https://example.com/next (HTTP 200)"), true);
  assert.equal(text.includes("done"), true);
});

test("refuses a redirect into a blocked address before requesting it", async () => {
  const recorded = fetchWith(
    () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/secret" } }),
  );
  const tool = createWebFetchTool({ fetch: recorded.fetch, resolve: resolver(PUBLIC) });
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/start",
  );
  assert.equal(recorded.urls.length, 1);
  const details = detailsOf(result);
  assert.equal(details.kind, "failed");
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_BLOCKED_ADDRESS");
  assert.equal(textOf(result).startsWith("WEB_FETCH_BLOCKED_ADDRESS: "), true);
});

test("refuses a name that resolves to any blocked address, without fetching", async () => {
  const recorded = fetchWith(() => {
    throw new Error("the tool must not fetch a blocked destination");
  });
  const tool = createWebFetchTool({
    fetch: recorded.fetch,
    resolve: resolver(PUBLIC, "10.0.0.1"),
  });
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/",
  );
  assert.equal(recorded.urls.length, 0);
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_BLOCKED_ADDRESS");
});

test("stops at the redirect budget", async () => {
  const recorded = fetchWith(
    () => new Response(null, { status: 302, headers: { location: "/again" } }),
  );
  const tool = createWebFetchTool({
    fetch: recorded.fetch,
    resolve: resolver(PUBLIC),
    maxRedirects: 2,
  });
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/start",
  );
  assert.equal(recorded.urls.length, 3);
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_REDIRECT_BLOCKED");
});

test("treats a non-2xx response as a fetched result, not a failure", async () => {
  const { tool } = toolWith(
    () => new Response("missing", { status: 404, headers: { "content-type": "text/plain" } }),
  );
  const result = await call(tool, "https://example.com/missing");
  assert.equal(result.isError, undefined);
  assert.equal(textOf(result).startsWith("Fetched https://example.com/missing (HTTP 404)"), true);
  assert.deepEqual(detailsOf(result), {
    kind: "fetched",
    url: "https://example.com/missing",
    statusCode: 404,
    truncated: false,
  });
});

test("refuses a binary content type", async () => {
  const { tool } = toolWith(
    () => new Response("not really a png", { headers: { "content-type": "image/png" } }),
  );
  const result = await call(tool, "https://example.com/image.png");
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_UNSUPPORTED_CONTENT_TYPE");
});

test("refuses an unsupported declared charset", async () => {
  const { tool } = toolWith(
    () =>
      new Response("hello", {
        headers: { "content-type": "text/plain; charset=no-such-thing" },
      }),
  );
  const result = await call(tool, "https://example.com/charset");
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_UNSUPPORTED_CONTENT_TYPE");
});

test("caps the response bytes and marks the body truncated", async () => {
  const { tool } = toolWith(
    () => new Response("0123456789abcdef", { headers: { "content-type": "text/plain" } }),
    { maxResponseBytes: 10 },
  );
  const result = await call(tool, "https://example.com/");
  const details = detailsOf(result);
  assert.equal(details.kind, "fetched");
  assert.equal(details.kind === "fetched" ? details.truncated : false, true);
  assert.equal(textOf(result).includes("(Content truncated."), true);
});

test("caps the rendered output and marks it truncated", async () => {
  const body = "x".repeat(1_000);
  const { tool } = toolWith(
    () => new Response(body, { headers: { "content-type": "text/plain" } }),
    { maxOutputChars: 120 },
  );
  const result = await call(tool, "https://example.com/");
  const details = detailsOf(result);
  assert.equal(details.kind === "fetched" ? details.truncated : false, true);
  assert.equal(textOf(result).length, 120);
  assert.equal(
    textOf(result).endsWith(
      "(Content truncated. Fetch a more specific URL or section for the full text.)",
    ),
    true,
  );
});

test("omits HTML nested beyond the conversion ceiling", async () => {
  const body = `<html><body>${"<div>".repeat(600)}x${"</div>".repeat(600)}</body></html>`;
  const { tool } = toolWith(() => new Response(body, { headers: { "content-type": "text/html" } }));
  const result = await call(tool, "https://example.com/deep");
  assert.equal(textOf(result).includes("[HTML content omitted: unable to convert safely.]"), true);
  assert.equal(textOf(result).includes("<div>"), false);
  assert.equal(detailsOf(result).kind, "fetched");
});

test("times out a fetch that never settles", async () => {
  const never = (async (_input: string | URL | Request, init?: RequestInit) =>
    await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(new DOMException("This operation was aborted", "AbortError")),
        { once: true },
      );
    })) as typeof globalThis.fetch;
  const tool = createWebFetchTool({
    fetch: never,
    resolve: resolver(PUBLIC),
    timeoutMs: 25,
  });
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/slow",
  );
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_TIMEOUT");
});

test("honors a caller abort before the request", async () => {
  const recorded = fetchWith(() => new Response("unused"));
  const tool = createWebFetchTool({ fetch: recorded.fetch, resolve: resolver(PUBLIC) });
  const controller = new AbortController();
  controller.abort();
  const result = await call(
    tool as ToolRegistration<never, WebFetchDetails>,
    "https://example.com/",
    controller.signal,
  );
  assert.equal(recorded.urls.length, 0);
  const details = detailsOf(result);
  assert.equal(details.kind === "failed" ? details.code : "", "WEB_FETCH_ABORTED");
});
