/**
 * Redaction at the tool-result boundary, before the result is committed.
 *
 * A key printed by `bash`, `env`, `git remote -v` or a failing `psql` otherwise
 * becomes a durable, searchable, provider-bound fact: the committed journal is the
 * FTS index's source, the next `@session:` reference's source and the next request's
 * source, so the value has to go before `runtime.commit` rather than at render.
 *
 * The set is deliberately small and named. Each rule masks only its captured value,
 * so a reader still sees which variable, header or query parameter carried it:
 * a short value is masked completely, a long one keeps six leading and four trailing
 * characters for debuggability. A value the host knows exactly (a credential it
 * holds) goes through {@link redactKnownValues}; that registry is empty today
 * because this host stores no credential, and it is typed so the first one has an
 * owner.
 *
 * Limits. This is a result boundary, not a document policy: a whole-file `read` the
 * reader asked for is not redacted, and a paged artifact is not re-redacted. The
 * patterns are lexical, so a secret split across a chunk boundary or encoded in a
 * way no rule names survives. {@link KEY_VALUE_EXCEPTIONS} lists the values the
 * key/value rule deliberately leaves alone; a new false positive is a bug to report
 * as another named exception, never a reason to widen a pattern silently.
 */

/** One named redaction rule: a global pattern and the mask it writes for a match. */
interface RedactionRule {
  /** The rule's name, for the doc and the tests. */
  readonly name: string;
  /**
   * A cheap linear pre-check: a text without the trigger cannot match the rule, so the
   * pattern never runs. This is what keeps a 400 KB command output from paying a
   * backtracking scan per rule; the quantifiers below are bounded for the same reason.
   */
  readonly trigger: RegExp;
  /** Global, so every occurrence in the text is masked. */
  readonly pattern: RegExp;
  /** The replacement for one match. */
  readonly mask: (match: RegExpExecArray) => string;
}

/**
 * Values the key/value rule leaves alone: type words, placeholders and the two
 * authorization scheme words (a header's secret is the value after the scheme, not the
 * scheme itself). Reported as named exceptions, not compiled away.
 */
export const KEY_VALUE_EXCEPTIONS: ReadonlySet<string> = new Set([
  "basic",
  "bearer",
  "boolean",
  "changeme",
  "mandatory",
  "none",
  "null",
  "number",
  "object",
  "optional",
  "placeholder",
  "redacted",
  "required",
  "string",
  "todo",
  "true",
  "false",
  "undefined",
  "unknown",
  "xxxx",
  "xxxxxxxx",
]);

/** The mask for one secret value: short values fully, long ones 6 + … + 4. */
export function maskSecret(value: string): string {
  if (value.length <= 16) return "*".repeat(value.length);
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

/** A value that is already a mask, so a second pass leaves it alone. */
function isMasked(value: string): boolean {
  return /^\*+$/u.test(value) || /^.{6}…/su.test(value);
}

/**
 * Exact secret values the host knows, longest first. Empty today: no credential
 * value lives in this host, so the registry is typed but unpopulated.
 */
export const KNOWN_SECRET_VALUES: readonly string[] = [];

/**
 * The named rules, in application order. The outer rules run first so a masked value
 * keeps its debuggable prefix: `KEY=sk-…` is masked whole by the key/value rule, and
 * the vendor-prefix rule then sees a mask rather than a second key to mask.
 *
 * Every quantifier is bounded and every rule has a linear trigger, because this pass
 * runs over whole command outputs: an unbounded `[A-Za-z0-9_.-]*` before a keyword is
 * quadratic on a long run without a separator, which made a 400 KB output take a minute.
 */
const SECRET_RULES: readonly RedactionRule[] = [
  {
    name: "authorization-scheme",
    // An authorization header in a curl line, a log line or a header dump.
    trigger: /\b(?:Bearer|Basic)\b/iu,
    pattern: /\b(Bearer|Basic)(\s{1,64})([A-Za-z0-9._~+/=-]{8,})/gi,
    mask: (match) => `${match[1] ?? ""}${match[2] ?? ""}${maskSecret(match[3] ?? "")}`,
  },
  {
    name: "connection-string",
    // `scheme://user:password@host` — the password half only.
    trigger: /:\/\//u,
    pattern: /\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/]{1,256}:)([^\s@/]{1,512})(@)/gi,
    mask: (match) => `${match[1] ?? ""}${maskSecret(match[2] ?? "")}${match[3] ?? ""}`,
  },
  {
    name: "query-parameter",
    // A pre-signed URL or an OAuth callback: the value has no vendor prefix.
    trigger: /[?&]/u,
    pattern:
      /([?&](?:access_token|refresh_token|id_token|token|api_key|apikey|client_secret|password|passwd|auth|secret|signature|sig|x-amz-signature|x-goog-signature|key)=)([^&\s#"'<>]{1,2048})/gi,
    mask: (match) => {
      const value = match[2] ?? "";
      return isMasked(value) ? match[0] : `${match[1] ?? ""}${maskSecret(value)}`;
    },
  },
  {
    name: "key-value",
    // `API_KEY=…`, `PASSWORD: …`, `client_secret = "…"` — an assignment whose name
    // says it holds a credential. The keyword must be delimited (`_`, `-`, `.`, a quote
    // or a string edge), so `UNAUTHORIZED:` and `estimateTokens = …` are words, not
    // assignments; the value floor keeps `MAX_TOKENS=4096` out.
    trigger:
      /(?<![A-Za-z])(?:API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET|SECRET|TOKEN|PASSWORD|PASSWD|AUTHORIZATION|AUTH)(?![A-Za-z])/iu,
    pattern:
      /((?:[A-Za-z0-9_.-]{0,40}(?<![A-Za-z])(?:API[_-]?KEY|ACCESS[_-]?KEY|PRIVATE[_-]?KEY|CLIENT[_-]?SECRET|SECRET|TOKEN|PASSWORD|PASSWD|AUTHORIZATION|AUTH)(?![A-Za-z])[A-Za-z0-9_.-]{0,40})\s{0,16}[=:]\s{0,16})(["']?)([^\s"'`&;,<>]{6,512})\2/gi,
    mask: (match) => {
      const value = match[3] ?? "";
      if (KEY_VALUE_EXCEPTIONS.has(value.toLowerCase()) || isMasked(value)) return match[0];
      const quote = match[2] ?? "";
      return `${match[1] ?? ""}${quote}${maskSecret(value)}${quote}`;
    },
  },
  {
    name: "vendor-prefix",
    // The prefixes of keys a provider issues; the body is the opaque part. `sk-`
    // alone would match prose ("sk-learn"), so each body has a floor. This rule runs
    // last: a value an outer rule already masked is a mask, not a second key.
    trigger: /sk-|sk_|rk_|gh[pousr]_|github_pat_|xox|AKIA|ASIA|AIza|glpat-|npm_|hf_/u,
    pattern:
      /\b(?:sk-[A-Za-z0-9_-]{10,}|sk_(?:live|test)_[A-Za-z0-9]{10,}|rk_(?:live|test)_[A-Za-z0-9]{10,}|gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|glpat-[A-Za-z0-9_-]{10,}|npm_[A-Za-z0-9]{10,}|hf_[A-Za-z0-9]{10,})\b/g,
    mask: (match) => maskSecret(match[0]),
  },
];

/** Apply one rule to every match in the text. */
function applyRule(text: string, rule: RedactionRule): string {
  if (!rule.trigger.test(text)) return text;
  const { pattern } = rule;
  pattern.lastIndex = 0;
  let out = "";
  let cursor = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
      continue;
    }
    out += text.slice(cursor, match.index) + rule.mask(match);
    cursor = match.index + match[0].length;
  }
  return cursor === 0 ? text : out + text.slice(cursor);
}

/**
 * Mask every exact value the host knows, longest first so a value that contains
 * another is masked whole. An empty registry (today's) returns the text unchanged.
 */
export function redactKnownValues(
  text: string,
  values: readonly string[] = KNOWN_SECRET_VALUES,
): string {
  if (values.length === 0) return text;
  let out = text;
  for (const value of [...values].sort((left, right) => right.length - left.length)) {
    if (value.length > 0 && out.includes(value)) out = out.replaceAll(value, maskSecret(value));
  }
  return out;
}

/**
 * The one redaction pass: the registry's exact values, then every named pattern.
 * Pure, and total: a text with no match comes back unchanged.
 */
export function redactSecrets(
  text: string,
  values: readonly string[] = KNOWN_SECRET_VALUES,
): string {
  if (text.length === 0) return text;
  let out = redactKnownValues(text, values);
  for (const rule of SECRET_RULES) out = applyRule(out, rule);
  return out;
}
