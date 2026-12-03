/**
 * The pure half of `web_fetch`: URL hygiene, the destination blocklist that runs
 * after DNS resolution, and response content classification. The tool module owns
 * transport, redirect following and HTML-to-markdown rendering.
 *
 * The blocklist is the security contract D6 chose: the host is one local user on a
 * loopback socket, so the model must not be able to turn `web_fetch` into a reader
 * for this machine's private network or a cloud metadata endpoint. Every resolved
 * address is checked, not only the first; a name that resolves to a public and a
 * private address is refused whole rather than gambled on.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Maximum accepted request URL length, matching the reference fetch provider. */
export const WEB_FETCH_MAX_URL_LENGTH = 2_048;

/** The addresses `web_fetch` refuses: private, loopback, link-local and metadata. */
export const WEB_FETCH_BLOCKED_HOSTNAMES: ReadonlySet<string> = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
  "instance-data.ec2.internal",
]);

/** A stable, model-routable failure code from the fetch boundary. */
export type WebFetchFailureCode =
  | "WEB_FETCH_INVALID_URL"
  | "WEB_FETCH_BLOCKED_URL"
  | "WEB_FETCH_BLOCKED_ADDRESS"
  | "WEB_FETCH_RESOLVE_FAILED"
  | "WEB_FETCH_REDIRECT_BLOCKED"
  | "WEB_FETCH_UNSUPPORTED_CONTENT_TYPE"
  | "WEB_FETCH_TIMEOUT"
  | "WEB_FETCH_ABORTED"
  | "WEB_FETCH_PROVIDER_ERROR";

/** A typed refusal or transport failure with its stable code. */
export class WebFetchError extends Error {
  readonly code: WebFetchFailureCode;

  constructor(message: string, code: WebFetchFailureCode, options?: ErrorOptions) {
    super(message, options);
    this.name = "WebFetchError";
    this.code = code;
  }
}

/** A hostname resolver: returns every address the name currently maps to. */
export type WebFetchResolver = (hostname: string) => Promise<readonly string[]>;

/** The production resolver. The tool revalidates each result before connecting. */
export const defaultWebFetchResolver: WebFetchResolver = async (hostname) => {
  const addresses = await lookup(hostname, { all: true });
  return addresses.map(({ address }) => address);
};

/**
 * Parse and validate a request or redirect URL. Only HTTP(S) is allowed, embedded
 * credentials are refused, and the length is bounded before DNS is asked anything.
 */
export function parseFetchUrl(input: string): URL {
  if (input.length > WEB_FETCH_MAX_URL_LENGTH) {
    throw new WebFetchError(
      `URL exceeds the maximum length of ${WEB_FETCH_MAX_URL_LENGTH}`,
      "WEB_FETCH_INVALID_URL",
    );
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch (error) {
    throw new WebFetchError(`invalid URL: ${input}`, "WEB_FETCH_INVALID_URL", { cause: error });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WebFetchError(
      `unsupported URL scheme "${url.protocol}" (only http and https are allowed)`,
      "WEB_FETCH_INVALID_URL",
    );
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new WebFetchError("credentials in URLs are not allowed", "WEB_FETCH_BLOCKED_URL");
  }
  return url;
}

/** The bare hostname for DNS: WHATWG keeps IPv6 brackets and a trailing dot. */
export function fetchHostname(url: URL): string {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  return hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
}

/** Whether the hostname itself is a known local or metadata name. */
export function isBlockedHostname(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, "");
  return (
    WEB_FETCH_BLOCKED_HOSTNAMES.has(name) ||
    name.endsWith(".localhost") ||
    // IPv6 literals arrive without brackets here; a dotted name is not an address.
    (isIP(name) !== 0 && isBlockedAddress(name))
  );
}

/**
 * Resolve every address a URL's host maps to and refuse the request if any of them
 * is private, loopback, link-local, metadata, reserved or otherwise non-public. The
 * check runs before every request, so a redirect cannot reach a destination the
 * first URL would have been refused for.
 */
export async function assertPublicDestination(
  url: URL,
  resolve: WebFetchResolver = defaultWebFetchResolver,
): Promise<void> {
  const hostname = fetchHostname(url);
  if (isBlockedHostname(hostname)) {
    throw new WebFetchError(
      `refusing ${hostname}: the name is local or a metadata endpoint`,
      "WEB_FETCH_BLOCKED_ADDRESS",
    );
  }
  const literal = isIP(hostname) !== 0;
  let addresses: readonly string[];
  if (literal) {
    addresses = [hostname];
  } else {
    try {
      addresses = await resolve(hostname);
    } catch (error) {
      throw new WebFetchError(
        `could not resolve ${hostname}: ${error instanceof Error ? error.message : String(error)}`,
        "WEB_FETCH_RESOLVE_FAILED",
        { cause: error },
      );
    }
  }
  if (addresses.length === 0) {
    throw new WebFetchError(
      `could not resolve ${hostname}: the resolver returned no address`,
      "WEB_FETCH_RESOLVE_FAILED",
    );
  }
  for (const address of addresses) {
    if (isBlockedAddress(address)) {
      throw new WebFetchError(
        `refusing ${hostname}: it resolves to the non-public address ${address}`,
        "WEB_FETCH_BLOCKED_ADDRESS",
      );
    }
  }
}

/** Parse a dotted-quad IPv4 address to its unsigned 32-bit value. */
function ipv4Value(address: string): number | undefined {
  const parts = address.split(".");
  if (parts.length !== 4) return undefined;
  let value = 0;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return undefined;
    const octet = Number(part);
    if (octet > 255) return undefined;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/** Whether an address is inside an IPv4 CIDR block. */
function inIPv4Cidr(value: number, base: string, bits: number): boolean {
  const baseValue = ipv4Value(base);
  if (baseValue === undefined) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (value & mask) === (baseValue & mask);
}

/** The IPv4 ranges that are not public destinations: one row per category. */
const BLOCKED_IPV4_RANGES: ReadonlyArray<readonly [string, number]> = [
  ["0.0.0.0", 8], // "this network": unspecified and not a peer.
  ["10.0.0.0", 8], // RFC 1918 private.
  ["100.64.0.0", 10], // Carrier-grade NAT; includes some cloud metadata addresses.
  ["127.0.0.0", 8], // Loopback.
  ["169.254.0.0", 16], // Link-local, including the 169.254.169.254 metadata address.
  ["172.16.0.0", 12], // RFC 1918 private.
  ["192.0.0.0", 24], // IETF protocol assignments.
  ["192.0.2.0", 24], // TEST-NET-1: documentation, never a service.
  ["192.168.0.0", 16], // RFC 1918 private.
  ["198.18.0.0", 15], // Benchmarking.
  ["198.51.100.0", 24], // TEST-NET-2.
  ["203.0.113.0", 24], // TEST-NET-3.
  ["224.0.0.0", 4], // Multicast.
  ["240.0.0.0", 4], // Reserved and broadcast.
];

/**
 * Whether one address is a destination `web_fetch` must not reach. An address the
 * parser does not recognise is refused: the blocklist fails closed.
 */
export function isBlockedAddress(address: string): boolean {
  const host = address.includes("%") ? address.slice(0, address.indexOf("%")) : address;
  const family = isIP(host);
  if (family === 4) {
    const value = ipv4Value(host);
    if (value === undefined) return true;
    return BLOCKED_IPV4_RANGES.some(([base, bits]) => inIPv4Cidr(value, base, bits));
  }
  if (family === 6) {
    const bytes = ipv6Bytes(host);
    return bytes === undefined ? true : isBlockedIPv6(bytes);
  }
  return true;
}

/** Parse an IPv6 address (including an embedded IPv4 tail) into 16 bytes. */
function ipv6Bytes(address: string): number[] | undefined {
  const halves = address.split("::");
  if (halves.length > 2) return undefined;
  const parseGroups = (part: string): number[] | undefined => {
    if (part === "") return [];
    const groups: number[] = [];
    const tokens = part.split(":");
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index] ?? "";
      if (token.includes(".")) {
        if (index !== tokens.length - 1) return undefined;
        const embedded = ipv4Value(token);
        if (embedded === undefined) return undefined;
        groups.push(embedded >>> 16, embedded & 0xffff);
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return undefined;
      groups.push(Number.parseInt(token, 16));
    }
    return groups;
  };
  const left = parseGroups(halves[0] ?? "");
  const right = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];
  if (left === undefined || right === undefined) return undefined;
  const total = left.length + right.length;
  if (halves.length === 2) {
    if (total > 7) return undefined;
    left.push(...new Array<number>(8 - total).fill(0));
  } else if (total !== 8) {
    return undefined;
  }
  const groups = halves.length === 2 ? [...left, ...right] : left;
  const bytes: number[] = [];
  for (const group of groups) {
    bytes.push(group >>> 8, group & 0xff);
  }
  return bytes.length === 16 ? bytes : undefined;
}

/** Whether a 16-byte IPv6 address is in a refused range. */
function isBlockedIPv6(bytes: readonly number[]): boolean {
  const first = bytes[0] ?? 0;
  const embeddedIPv4 = (): string => {
    const ipv4 =
      ((bytes[12] ?? 0) << 24) |
      ((bytes[13] ?? 0) << 16) |
      ((bytes[14] ?? 0) << 8) |
      (bytes[15] ?? 0);
    return `${(ipv4 >>> 24) & 0xff}.${(ipv4 >>> 16) & 0xff}.${(ipv4 >>> 8) & 0xff}.${ipv4 & 0xff}`;
  };
  // 64:ff9b::/96 NAT64: its last four bytes are the real IPv4 destination.
  if (
    first === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b &&
    bytes.slice(4, 12).every((byte) => byte === 0)
  ) {
    return isBlockedAddress(embeddedIPv4());
  }
  if (first === 0) {
    const firstTenZero = bytes.slice(0, 10).every((byte) => byte === 0);
    const mappedOrCompatible =
      firstTenZero &&
      ((bytes[10] === 0xff && bytes[11] === 0xff) || (bytes[10] === 0 && bytes[11] === 0));
    // ::, ::1 and IPv4-compatible forms all take the embedded-address path.
    return mappedOrCompatible ? isBlockedAddress(embeddedIPv4()) : true;
  }
  if ((first & 0xfe) === 0xfc) return true; // fc00::/7 unique-local.
  if (first === 0xfe && ((bytes[1] ?? 0) & 0xc0) === 0x80) return true; // fe80::/10 link-local.
  if (first === 0xff) return true; // ff00::/8 multicast.
  if (first === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true; // 2001:db8::/32.
  if (first === 0x20 && bytes[1] === 0x01 && bytes[2] === 0 && bytes[3] === 0) return true; // 2001::/32 Teredo.
  if (first === 0x20 && bytes[1] === 0x02) return true; // 2002::/16 6to4.
  return false;
}

/** The body kinds `web_fetch` decodes. */
export type WebFetchContentKind = "html" | "text";

/**
 * Classify a response `Content-Type` into a decodable body kind. HTML is converted
 * to Markdown; the text family and structured text pass through; binary and
 * non-text media are refused rather than decoded as mojibake.
 */
export function classifyContentType(contentType: string | null): WebFetchContentKind | undefined {
  const mime = (contentType ?? "").replace(/;.*$/s, "").trim().toLowerCase();
  if (mime === "text/html" || mime === "application/xhtml+xml") return "html";
  if (mime.startsWith("text/")) return "text";
  if (
    mime === "application/json" ||
    mime === "application/xml" ||
    mime.endsWith("+json") ||
    mime.endsWith("+xml")
  ) {
    return "text";
  }
  return undefined;
}

/** Extract the declared charset, defaulting to UTF-8 when the header omits one. */
export function decoderForCharset(contentType: string | null): TextDecoder {
  const match = /;\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(contentType ?? "");
  const charset = match?.[1]?.trim().toLowerCase() ?? "utf-8";
  try {
    return new TextDecoder(charset);
  } catch (error) {
    throw new WebFetchError(
      `unsupported charset "${charset}"`,
      "WEB_FETCH_UNSUPPORTED_CONTENT_TYPE",
      { cause: error },
    );
  }
}
