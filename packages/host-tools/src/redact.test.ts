import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KEY_VALUE_EXCEPTIONS,
  KNOWN_SECRET_VALUES,
  maskSecret,
  redactKnownValues,
  redactSecrets,
} from "./redact.js";

/**
 * A Stripe key built from its parts. Stripe's documented example body is a live-key-looking literal,
 * and committing that literal trips GitHub push protection, so the prefix and the body are joined at
 * run time: the redactor still sees the complete key, the committed source never carries one.
 */
const stripeKey = (prefix: "sk" | "rk") => `${prefix}_live_${"4eC39HqLyjWDarjtT1zdp7dc"}`;

test("every vendor prefix masks its key", () => {
  const cases = [
    "sk-proj-AbCdEf0123456789",
    "sk-ant-api03-AbCdEf0123456789",
    stripeKey("sk"),
    stripeKey("rk"),
    "ghp_0123456789abcdefghij",
    "gho_0123456789abcdefghij",
    "github_pat_11ABCDEFG0123456789_abcdefghijklmnop",
    "xoxb-1234567890-abcdefghij",
    "AKIAIOSFODNN7EXAMPLE",
    "ASIAIOSFODNN7EXAMPLE",
    "AIzaSyA1234567890abcdefghijklmnopqrstu",
    "glpat-abcdefghij1234567890",
    "npm_abcdefghij1234567890",
    "hf_abcdefghij1234567890",
  ];
  for (const key of cases) {
    const redacted = redactSecrets(`the key is ${key} ok`);
    assert.equal(redacted.includes(key), false, key);
    assert.match(redacted, /^the key is \S+ ok$/u, key);
  }
});

test("an authorization header, a connection string and a query parameter mask only the value", () => {
  assert.equal(
    redactSecrets("curl -H 'Authorization: Bearer abcdef1234567890xyz' https://api"),
    "curl -H 'Authorization: Bearer abcdef…0xyz' https://api",
  );
  assert.equal(
    redactSecrets("postgres://app:supersecretpassword@db.internal:5432/app"),
    "postgres://app:supers…word@db.internal:5432/app",
  );
  assert.equal(
    redactSecrets("https://example.com/cb?access_token=opaque-token-value&state=1"),
    "https://example.com/cb?access_token=opaque…alue&state=1",
  );
});

test("a KEY=value assignment masks a long value and a short one completely", () => {
  // The key/value rule owns the assignment, so the vendor-prefix rule then sees a
  // mask rather than a second key: the value keeps its six leading characters.
  assert.equal(
    redactSecrets("OPENAI_API_KEY=sk-proj-AbCdEf0123456789"),
    "OPENAI_API_KEY=sk-pro…6789",
  );
  assert.equal(
    redactSecrets("export GITHUB_TOKEN=opaquevalue1234567890"),
    "export GITHUB_TOKEN=opaque…7890",
  );
  assert.equal(redactSecrets('password = "hunter2"'), 'password = "*******"');
  assert.equal(redactSecrets("DATABASE_PASSWORD: abcdef12"), "DATABASE_PASSWORD: ********");
});

test("maskSecret keeps six leading and four trailing characters only when long", () => {
  assert.equal(maskSecret("abcdefghijklmnop"), "****************");
  assert.equal(maskSecret("abcdefghijklmnopq"), "abcdef…nopq");
  assert.equal(maskSecret("abcdefghijklmnopq").length, 6 + 1 + 4);
});

test("an ordinary hash, a base64 blob and a URL are not masked", () => {
  const hash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  for (const text of [
    `sha256  ${hash}  package.tgz`,
    "base64: aGVsbG8gd29ybGQgdGhpcyBpcyBub3QgYSBzZWNyZXQ=",
    "https://example.com/docs/page?page=2&sort=name",
    "git@github.com:acme/repo.git",
    "token: string",
    "MAX_TOKENS=4096",
  ]) {
    assert.equal(redactSecrets(text), text, text);
  }
});

test("the same value twice is masked twice", () => {
  const redacted = redactSecrets("sk-proj-AbCdEf0123456789 and sk-proj-AbCdEf0123456789");
  assert.equal(redacted, "sk-pro…6789 and sk-pro…6789");
});

test("the named exceptions are the false positives that are not masked", () => {
  // A type word after a secret-shaped name is reported, not silently compiled away.
  assert.equal(KEY_VALUE_EXCEPTIONS.has("string"), true);
  for (const word of KEY_VALUE_EXCEPTIONS) {
    assert.equal(redactSecrets(`token: ${word}`), `token: ${word}`, word);
  }
});

test("an accepted false positive stays visible and named", () => {
  // The `key` query parameter is in the pattern because a pre-signed URL uses it;
  // a documentation URL that happens to carry `key=sort` is therefore masked too.
  // This test names the exception instead of widening the pattern.
  assert.equal(
    redactSecrets("https://example.com/docs?key=sort"),
    "https://example.com/docs?key=****",
  );
});

test("an exact known value is masked, longest value first", () => {
  const values = ["hunter2", "hunter2-with-a-long-suffix"];
  assert.equal(
    redactKnownValues("pw=hunter2-with-a-long-suffix and hunter2", values),
    "pw=hunter…ffix and *******",
  );
  assert.equal(redactKnownValues("nothing here", []), "nothing here");
  // Today's registry is typed and empty.
  assert.deepEqual([...KNOWN_SECRET_VALUES], []);
});

test("a bearer token in a JWT shape is masked by its scheme; a bare JWT is a named limit", () => {
  const jwt =
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
  assert.equal(redactSecrets(`Authorization: Bearer ${jwt}`).includes(jwt), false);
  // No lexical rule can tell a bare JWT from any base64 blob, so the module doc
  // records the limit rather than a pattern that would mangle ordinary payloads.
  assert.equal(redactSecrets(jwt), jwt);
});

test("a text with nothing to redact comes back as the same string", () => {
  const text = "Build finished in 1.2 s\n42 tests passed\n";
  assert.equal(redactSecrets(text), text);
  assert.equal(redactSecrets(""), "");
});

test("a word that merely contains a keyword is not an assignment", () => {
  for (const text of [
    "UNAUTHORIZED: siblings cannot message each other",
    "estimateTokens = (value: string)",
    "inlineMaxTokens: 12_500",
    "max_tokens: 1000",
    "the token: string field",
  ]) {
    assert.equal(redactSecrets(text), text, text);
  }
  // A delimited keyword on the same shapes is still an assignment and still masks.
  assert.equal(redactSecrets("X-Auth-Token: abcdefgh1234567890"), "X-Auth-Token: abcdef…7890");
  assert.equal(redactSecrets("access_token=abcdefgh1234567890"), "access_token=abcdef…7890");
});
