/** Opt-in production-page DOM measurements. Owns only processes/roots created by this lane. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CHORD_PORT } from "../packages/contracts/src/index.js";
import {
  serveGateway,
  type Gateway,
  type GatewayHost,
  type GatewayRuntimeController,
} from "../packages/host-gateway/src/index.js";
import { openTestHost } from "../apps/backend/src/testing/test-host.js";
import type { Host } from "../apps/backend/src/host.js";
import { createFeedMeasurements } from "../apps/backend/src/view/feed-measurement.js";
import {
  BROWSER_FIXTURES,
  isBrowserFixture,
  turnPrompt,
  turnReply,
  type BrowserFixtureId,
} from "./perf-fixtures.ts";
import { finalSeededAnswer, fixtureHostOptions, prepareFixture } from "./perf-seed.ts";
import {
  createPerfProbeSource,
  createPerfProbeSmokeSource,
  parsePerfProbeDrain,
  type PerfProbeDrain,
  type PerfProbeRecord,
} from "./perf-probe.ts";
import {
  aggregatePerfErrors,
  assemblePerfResult,
  createPerfIdentity,
  formatPerfResult,
  normalizePerfError,
  PerfError,
  perfValidity,
  summarizeBrowser,
  summarizeHost,
  type PerfFixtureResult,
  type PerfIdentity,
  type PerfResult,
} from "./perf-report.ts";
import {
  assertPortAvailable,
  attachOwnedBrowser,
  browserArguments,
  cleanupOwnedProcess,
  closeOwnedBrowser,
  createBrowserProfile,
  discoverBrowser,
  findAvailablePort,
  PERF_BROWSER_VIEWPORT,
  spawnOwnedProcess,
  validateOutputPath,
  waitForOwnedExit,
  waitForServer,
  withPerfDeadline,
  writePerfOutput,
  type OwnedProcess,
  type PerfCdp,
} from "./perf-cdp.ts";

/** Healthy scripted fixtures use the gateway's controller seam without owning recovery or a Host. */
export function createFixtureGatewayController(host: GatewayHost): GatewayRuntimeController {
  const generation = randomUUID();
  return {
    health: () => ({ kind: "ready", generation }),
    watchHealth: (listener) => {
      listener({ kind: "ready", generation });
      // Static readiness retains no registration; disposal is intentionally idempotent.
      return () => {};
    },
    invoke: async (expectedGeneration, _operation, body, caller) => {
      if (expectedGeneration !== generation)
        throw new PerfError(
          "PERF_INVALID_RUN",
          "gateway-generation",
          "Fixture gateway generation does not match its ready controller.",
          { field: "generation" },
        );
      return body({ id: randomUUID(), generation, host, context: caller });
    },
    recover: () => ({
      kind: "refused",
      code: "HOST_RECOVERY_NOT_ALLOWED",
      field: "health.kind",
      diagnostic: "The host is ready and cannot recover.",
    }),
  };
}

export interface BrowserOptions {
  readonly fixtures: readonly BrowserFixtureId[];
  readonly repeat: number;
  readonly headless: boolean;
  readonly out: string | null;
}
export function parseBrowserOptions(argv: readonly string[]): BrowserOptions {
  let fixtures: readonly BrowserFixtureId[] = ["entries-3k"];
  let repeat = 30;
  let headless = false;
  let out: string | null = null;
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]!;
    if (flag === "--" && index === 0) continue;
    if (!["--fixtures", "--repeat", "--headless", "--out"].includes(flag) || seen.has(flag)) {
      throw new PerfError("PERF_CLI_INVALID", "argv", `Unknown or repeated option ${flag}`, {
        field: flag,
      });
    }
    seen.add(flag);
    if (flag === "--headless") {
      headless = true;
      continue;
    }
    const value = argv[++index];
    if (value === undefined || value.length === 0 || value.startsWith("--"))
      throw new PerfError("PERF_CLI_INVALID", "argv", `Missing value for ${flag}`, { field: flag });
    if (flag === "--fixtures") {
      const ids = value.split(",");
      if (!ids.every(isBrowserFixture) || new Set(ids).size !== ids.length)
        throw new PerfError(
          "PERF_CLI_INVALID",
          "argv",
          `Expected distinct fixture ids: ${BROWSER_FIXTURES.join(",")}`,
          { field: flag },
        );
      fixtures = ids;
    } else if (flag === "--repeat") {
      repeat = Number(value);
      if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(repeat) || repeat < 10)
        throw new PerfError("PERF_CLI_INVALID", "argv", "Repeat must be a safe integer >=10", {
          field: flag,
        });
    } else out = value;
  }
  return { fixtures, repeat, headless, out };
}

export interface PageWitness {
  readonly replyPresent: boolean;
  readonly idle: boolean;
  readonly canLoadEarlier: boolean;
  readonly probe: PerfProbeDrain;
}
/** Existing DOM only; the exact text must occur in the transcript, never elsewhere in the page. */
export function pageWitnessExpression(expected: string): string {
  return `(() => {
    const transcript=document.querySelector('[data-chat-transcript]');
    const form=document.querySelector('form[aria-label="Composer"]');
    const textarea=document.querySelector('textarea#chat-composer-input');
    const replyPresent=!!transcript && Array.from(transcript.querySelectorAll('*')).some(node=>node.textContent===${JSON.stringify(expected)});
    const idle=!!textarea && !textarea.disabled && !!form && !!form.querySelector('button[aria-label="Send message"]') && !form.querySelector('button[aria-label="Stop generating"]');
    const earlier=transcript && Array.from(transcript.querySelectorAll('button')).find(node=>node.textContent==='Load earlier');
    if(typeof globalThis.__daPerfDrain!=='function') return null;
    return {replyPresent,idle,canLoadEarlier:!!earlier && !earlier.disabled,probe:globalThis.__daPerfDrain('read')};
  })()`;
}
export function parsePageWitness(value: unknown): PageWitness | null {
  if (value === null) return null;
  if (
    value === null ||
    typeof value !== "object" ||
    !("replyPresent" in value) ||
    typeof value.replyPresent !== "boolean" ||
    !("idle" in value) ||
    typeof value.idle !== "boolean" ||
    !("canLoadEarlier" in value) ||
    typeof value.canLoadEarlier !== "boolean" ||
    !("probe" in value)
  ) {
    throw new PerfError("PERF_CDP_FAILED", "page-witness", "Malformed page witness");
  }
  return {
    replyPresent: value.replyPresent,
    idle: value.idle,
    canLoadEarlier: value.canLoadEarlier,
    probe: parsePerfProbeDrain(value.probe),
  };
}
export interface WitnessPorts {
  readonly read: () => Promise<PageWitness | null>;
  readonly now: () => number;
  readonly pause: () => Promise<void>;
  readonly retain: (drain: PerfProbeDrain) => void;
  readonly active?: () => boolean;
  readonly phase?: PerfProbeDrain["phase"];
}
/** Reply+idle is insufficient: the same observation must include the second quiet callback. */
export async function waitForPageWitness(
  operation: string,
  ports: WitnessPorts,
  ready: (value: PageWitness) => boolean = () => true,
): Promise<PageWitness> {
  const deadline = ports.now() + 30000;
  while (ports.now() < deadline) {
    if (ports.active?.() === false)
      throw new PerfError("PERF_INVALID_RUN", operation, "Page witness cancelled during cleanup");
    const value = await ports.read();
    if (ports.active?.() === false)
      throw new PerfError("PERF_INVALID_RUN", operation, "Page witness cancelled during cleanup");
    if (value === null) {
      await ports.pause();
      continue;
    }
    ports.retain(value.probe);
    if (ports.phase !== undefined && value.probe.phase !== ports.phase)
      throw new PerfError(
        "PERF_INVALID_RUN",
        "classify",
        `${operation}: expected probe ${ports.phase}, observed ${value.probe.phase}`,
      );
    if (value.probe.hidden || value.probe.sockets.failed || value.probe.overflow)
      throw new PerfError(
        "PERF_INVALID_RUN",
        "classify",
        `${operation}: hidden, failed socket or overflow`,
      );
    if (
      value.replyPresent &&
      value.idle &&
      value.probe.pending === null &&
      value.probe.quietCallbacks === 2 &&
      ready(value)
    )
      return value;
    await ports.pause();
  }
  throw new PerfError("PERF_TIMEOUT", operation, `${operation} exceeded 30000 ms deadline`);
}

export function composerSubmitExpression(prompt: string): string {
  return `(() => {
    const input=document.querySelector('textarea#chat-composer-input');
    const form=document.querySelector('form[aria-label="Composer"]');
    if(!input || input.disabled || !form || form.querySelector('button[aria-label="Stop generating"]')) throw new Error('Composer not idle');
    const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
    setter.call(input,${JSON.stringify(prompt)}); input.dispatchEvent(new Event('input',{bubbles:true}));
    return true;
  })()`;
}
const SEND_EXPRESSION = `(() => {const form=document.querySelector('form[aria-label="Composer"]'); const button=form && form.querySelector('button[aria-label="Send message"]'); if(!button || button.disabled) return false; button.click(); return true;})()`;
const EARLIER_EXPRESSION = `(() => {const t=document.querySelector('[data-chat-transcript]');const b=t && Array.from(t.querySelectorAll('button')).find(b=>b.textContent==='Load earlier');if(!b || b.disabled) return false;b.click();return true;})()`;
const sleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

export interface CloseOwner {
  readonly operation: string;
  close(): Promise<unknown>;
}
/** Every close is attempted concurrently; order of returned failures is input order, not race order. */
export async function closeIndependentOwners(
  owners: readonly CloseOwner[],
  deadline: typeof withPerfDeadline = withPerfDeadline,
): Promise<unknown[]> {
  const outcomes = await Promise.all(
    owners.map(async (owner) => {
      try {
        await deadline(
          Promise.resolve().then(() => owner.close()),
          owner.operation,
          30000,
        );
        return null;
      } catch (error) {
        return error;
      }
    }),
  );
  return outcomes.filter((error) => error !== null);
}
function requiredString(value: Record<string, unknown>, field: string, operation: string): string {
  const result = value[field];
  if (typeof result !== "string" || result.length === 0)
    throw new PerfError("PERF_CDP_FAILED", operation, `Missing ${field}`, { field });
  return result;
}
function portBusy(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EADDRINUSE";
}

/** Only the standalone CLI supplies process.exit; imported helpers never arm a hard exit. */
export function createBrowserCleanupGuard(
  onTimeout: () => void,
  timer: (run: () => void, ms: number) => () => void = (run, ms) => {
    const handle = setTimeout(run, ms);
    handle.unref();
    return () => clearTimeout(handle);
  },
): () => () => void {
  return () => timer(onTimeout, 60000);
}

/** Replace only lane boundaries in tests, never the orchestration being tested. */
export interface BrowserLanePorts {
  readonly paths: () => Promise<{ checkout: string; repository: string }>;
  readonly temporaryRoot: () => Promise<string>;
  readonly checkPort: typeof assertPortAvailable;
  readonly discover: typeof discoverBrowser;
  readonly spawn: typeof spawnOwnedProcess;
  readonly waitExit: typeof waitForOwnedExit;
  readonly cleanupProcess: typeof cleanupOwnedProcess;
  readonly serverPort: typeof findAvailablePort;
  readonly serverReady: typeof waitForServer;
  readonly prepare: typeof prepareFixture;
  readonly openHost: typeof openTestHost;
  readonly gateway: typeof serveGateway;
  readonly profile: typeof createBrowserProfile;
  readonly attach: typeof attachOwnedBrowser;
  readonly closeBrowser: typeof closeOwnedBrowser;
  readonly validateOutput: typeof validateOutputPath;
  readonly writeOutput: typeof writePerfOutput;
  readonly identity: typeof createPerfIdentity;
  readonly deadline: typeof withPerfDeadline;
  readonly now: () => number;
  readonly pause: () => Promise<void>;
  readonly beginCleanup: () => () => void;
}
const browserPorts: BrowserLanePorts = {
  paths: async () => {
    const checkout = await realpath(fileURLToPath(new URL("..", import.meta.url)));
    const repository = dirname(
      execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
        cwd: checkout,
        encoding: "utf8",
        timeout: 2000,
        maxBuffer: 4096,
      }).trim(),
    );
    return { checkout, repository };
  },
  temporaryRoot: () => mkdtemp(join(tmpdir(), "da-perf-browser-")),
  checkPort: assertPortAvailable,
  discover: discoverBrowser,
  spawn: spawnOwnedProcess,
  waitExit: waitForOwnedExit,
  cleanupProcess: cleanupOwnedProcess,
  serverPort: findAvailablePort,
  serverReady: waitForServer,
  prepare: prepareFixture,
  openHost: openTestHost,
  gateway: serveGateway,
  profile: createBrowserProfile,
  attach: attachOwnedBrowser,
  closeBrowser: closeOwnedBrowser,
  validateOutput: validateOutputPath,
  writeOutput: writePerfOutput,
  identity: createPerfIdentity,
  deadline: withPerfDeadline,
  now: () => performance.now(),
  pause: () => sleep(25),
  beginCleanup: () => () => {},
};
interface CleanupScope {
  begin(): void;
  complete(): void;
}

interface FixtureExecution {
  readonly fixture: PerfFixtureResult;
  readonly primary: unknown;
  readonly cleanupFailures: readonly unknown[];
  readonly browserEscalated: boolean;
  readonly browserIdentity: PerfIdentity["browser"];
  readonly removed: boolean;
}
async function runFixture(
  options: BrowserOptions,
  id: BrowserFixtureId,
  runRoot: string,
  origin: string,
  binary: { executable: string; version: string },
  ports: BrowserLanePorts,
  scope: CleanupScope,
  closeServer: () => Promise<void>,
): Promise<FixtureExecution> {
  const fixtureRoot = join(runRoot, id);
  await mkdir(fixtureRoot);
  const collector = createFeedMeasurements();
  let host: Host | null = null;
  let fixtureClosing = false;
  let hostOpening: Promise<Host> | null = null;
  let gateway: Gateway | null = null;
  let browser: OwnedProcess | null = null;
  let cdp: PerfCdp | null = null;
  let page: string | undefined;
  let browserIdentity: PerfIdentity["browser"] = null;
  let primary: unknown = null;
  const cleanupFailures: unknown[] = [];
  let browserEscalated = false;
  const drainState: { last: PerfProbeDrain | null } = { last: null };
  const records: PerfProbeRecord[] = [];
  let laneOverflow = false;
  let measuring = false;
  let epochStarted = false;
  let removed = false;
  const retain = (drain: PerfProbeDrain) => {
    drainState.last = drain;
    if (!measuring) return;
    for (const record of drain.records) {
      if (records.length >= 4096) laneOverflow = true;
      else records.push(record);
    }
  };
  try {
    const prepared = await ports.prepare(fixtureRoot, id);
    hostOpening = ports.openHost({ ...fixtureHostOptions(prepared), feedMeasurements: collector });
    host = await ports.deadline(hostOpening, `fixture-${id}-host-open`, 30000);
    const listed = await host.listSessions();
    const workspaces = await host.listWorkspaces();
    if (
      !listed.some((row) => row.id === prepared.sessionId) ||
      !workspaces.workspaces.some(
        (row) =>
          row.workspaceId === prepared.workspaceId && row.sessionIds.includes(prepared.sessionId),
      )
    ) {
      throw new PerfError(
        "PERF_SEED_FAILED",
        "list-session",
        `Fixture ${id}: listed session/workspace association missing`,
      );
    }
    try {
      gateway = await ports.gateway(createFixtureGatewayController(host), CHORD_PORT);
    } catch (cause) {
      if (portBusy(cause))
        throw new PerfError(
          "PERF_PORT_BUSY",
          "gateway-bind",
          `CHORD_PORT ${CHORD_PORT} became occupied`,
          { field: "CHORD_PORT", cause },
        );
      throw cause;
    }
    const profile = await ports.profile(runRoot);
    const switches = browserArguments(profile, options.headless);
    browserIdentity = {
      version: binary.version,
      mode: options.headless ? "headless" : "headed",
      viewport: PERF_BROWSER_VIEWPORT,
      switches,
    };
    browser = await ports.spawn("browser", binary.executable, switches, {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
    });
    cdp = await ports.attach(browser, profile);
    const targets = await cdp.send("Target.getTargets");
    if (!Array.isArray(targets.targetInfos))
      throw new PerfError("PERF_CDP_FAILED", "Target.getTargets", "Missing target list");
    const pages = targets.targetInfos.filter(
      (target: unknown): target is Record<string, unknown> =>
        target !== null && typeof target === "object" && "type" in target && target.type === "page",
    );
    if (pages.length !== 1)
      throw new PerfError(
        "PERF_CDP_FAILED",
        "Target.getTargets",
        `Expected one owned page, found ${pages.length}`,
      );
    const targetId = requiredString(pages[0]!, "targetId", "Target.getTargets");
    page = requiredString(
      await cdp.send("Target.attachToTarget", { targetId, flatten: true }),
      "sessionId",
      "Target.attachToTarget",
    );
    await cdp.send("Page.enable", {}, page);
    await cdp.send("Runtime.enable", {}, page);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { ...PERF_BROWSER_VIEWPORT, deviceScaleFactor: 1, mobile: false },
      page,
    );
    try {
      if (
        (await cdp.evaluate(createPerfProbeSmokeSource(`ws://127.0.0.1:${CHORD_PORT}`), page)) !==
        true
      )
        throw new Error("Capability smoke returned false");
    } catch (cause) {
      throw new PerfError(
        "PERF_PROBE_UNSUPPORTED",
        "capability-smoke",
        `Fixture ${id}: browser probe capability unavailable`,
        { cause },
      );
    }
    await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: createPerfProbeSource(`ws://127.0.0.1:${CHORD_PORT}`) },
      page,
    );
    await cdp.send(
      "Page.navigate",
      { url: `${origin}/dashboard/chat/${encodeURIComponent(prepared.sessionId)}` },
      page,
    );
    const connection = cdp;
    const pageSession = page;
    const witnessPorts = (expected: string): WitnessPorts => ({
      read: async () =>
        parsePageWitness(await connection.evaluate(pageWitnessExpression(expected), pageSession)),
      now: ports.now,
      pause: ports.pause,
      retain,
      active: () => !fixtureClosing,
      phase: measuring ? "measuring" : "startup",
    });
    await ports.deadline(
      waitForPageWitness("page-ready", witnessPorts(finalSeededAnswer(id))),
      "page-ready",
      30000,
    );
    const opening = collector
      .snapshot()
      .records.find(
        (record) =>
          record.kind === "open" &&
          record.sessionId === prepared.conversationId &&
          record.outcome === "published",
      );
    if (opening?.entries !== prepared.initialEntries)
      throw new PerfError(
        "PERF_SEED_FAILED",
        "page-open-count",
        `Fixture ${id}: expected full count ${prepared.initialEntries}, observed ${opening?.entries ?? "not-observed"}`,
      );
    if (id === "window-100") {
      const targetRows = () =>
        collector
          .snapshot()
          .records.filter(
            (record) =>
              record.sessionId === prepared.conversationId && record.outcome === "published",
          );
      let turns = targetRows().at(-1)?.windowTurns ?? 0;
      while (turns < 100) {
        const prior = turns;
        const priorReceipts = drainState.last?.totals.receipts ?? 0;
        if ((await connection.evaluate(EARLIER_EXPRESSION, pageSession)) !== true)
          throw new PerfError(
            "PERF_SEED_FAILED",
            "load-earlier",
            `Fixture ${id}: missing enabled real earlier control`,
          );
        await ports.deadline(
          waitForPageWitness(
            "window-expand",
            witnessPorts(finalSeededAnswer(id)),
            (value) =>
              value.probe.totals.receipts > priorReceipts &&
              (targetRows().at(-1)?.windowTurns ?? 0) > prior,
          ),
          "window-expand",
          30000,
        );
        turns = targetRows().at(-1)?.windowTurns ?? 0;
      }
      if (turns !== 100)
        throw new PerfError(
          "PERF_SEED_FAILED",
          "window-count",
          `Fixture ${id}: expected100 user turns, observed ${turns}`,
        );
      // The presenter stops drawing the earlier control once the window holds
      // HISTORY_TURN_LIMIT turns (present.ts), so the capped window must offer no
      // further load; a control here would mean the cap moved.
      if ((await connection.evaluate(EARLIER_EXPRESSION, pageSession)) !== false)
        throw new PerfError(
          "PERF_SEED_FAILED",
          "window-cap",
          `Fixture ${id}: capped window still offers an earlier page`,
        );
      if (targetRows().at(-1)?.windowTurns !== 100)
        throw new PerfError("PERF_SEED_FAILED", "window-cap", `Fixture ${id}: cap changed`);
    }
    // The witness immediately preceding begin includes the known seed answer and quiet2.
    await ports.deadline(
      waitForPageWitness("page-ready", witnessPorts(finalSeededAnswer(id))),
      "page-ready",
      30000,
    );
    measuring = true;
    const begun = parsePerfProbeDrain(
      await connection.evaluate("globalThis.__daPerfDrain('begin')", pageSession),
    );
    if (
      begun.phase !== "measuring" ||
      begun.pending !== null ||
      begun.totals.receipts !== 0 ||
      begun.records.length !== 0
    )
      throw new PerfError(
        "PERF_INVALID_RUN",
        "classify",
        "Probe begin did not start a fresh measuring epoch",
      );
    epochStarted = true;
    retain(begun);
    for (let turn = 1; turn <= options.repeat; turn++) {
      await ports.deadline(
        (async () => {
          if (
            (await connection.evaluate(
              composerSubmitExpression(turnPrompt(id, turn)),
              pageSession,
            )) !== true
          )
            throw new PerfError(
              "PERF_SEED_FAILED",
              "composer-input",
              `Fixture ${id} turn ${turn}: input failed`,
            );
          // Let the controlled textarea's onInput render enable Send; never submit via a host call.
          const end = ports.now() + 30000;
          while (true) {
            if (fixtureClosing)
              throw new PerfError(
                "PERF_INVALID_RUN",
                "composer-send",
                "Turn cancelled during cleanup",
              );
            const sent = await connection.evaluate(SEND_EXPRESSION, pageSession);
            if (fixtureClosing)
              throw new PerfError(
                "PERF_INVALID_RUN",
                "composer-send",
                "Turn cancelled during cleanup",
              );
            if (sent === true) break;
            if (ports.now() >= end)
              throw new PerfError(
                "PERF_TIMEOUT",
                "composer-send",
                `Fixture ${id} turn ${turn}: Send stayed disabled`,
              );
            await ports.pause();
          }
          await waitForPageWitness(`turn-${turn}`, witnessPorts(turnReply(id, turn)));
        })(),
        `turn-${turn}`,
        30000,
      );
    }
    const ended = parsePerfProbeDrain(
      await connection.evaluate("globalThis.__daPerfDrain('end')", pageSession),
    );
    retain(ended);
    if (ended.phase !== "ended")
      throw new PerfError(
        "PERF_INVALID_RUN",
        "classify",
        "Probe end did not finish the measuring epoch",
      );
    measuring = false;
    if (cdp.failed) throw new PerfError("PERF_CDP_FAILED", "fixture", "Unexpected CDP failure");
  } catch (error) {
    primary = error;
  } finally {
    fixtureClosing = true;
    scope.begin();
    const cleanup = async () => {
      if (cdp !== null && page !== undefined && measuring) {
        try {
          retain(parsePerfProbeDrain(await cdp.evaluate("globalThis.__daPerfDrain('end')", page)));
        } catch (error) {
          cleanupFailures.push(error);
        }
        measuring = false;
      }
      if (browser !== null) {
        try {
          browserEscalated = (await ports.closeBrowser(cdp, browser, page)).escalated;
        } catch (error) {
          cleanupFailures.push(error);
        }
      } else cdp?.close();
      // A shared server stays live only between successful fixtures, not terminal cleanup.
      if (id === options.fixtures.at(-1) || primary !== null) {
        try {
          await closeServer();
        } catch (error) {
          cleanupFailures.push(error);
        }
      }
      const closing: CloseOwner[] = [];
      if (gateway !== null) {
        const owner = gateway;
        closing.push({ operation: "gateway-close", close: () => owner.close() });
      }
      if (hostOpening !== null) {
        const opening = hostOpening;
        closing.push({
          operation: "host-close",
          close: async () => {
            const owner = await opening.catch(() => null);
            if (owner !== null) await owner.close();
          },
        });
      }
      cleanupFailures.push(...(await closeIndependentOwners(closing, ports.deadline)));
    };
    await ports.deadline(cleanup(), "fixture-cleanup", 60000).catch((error) => {
      cleanupFailures.push(error);
    });
    collector.seal();
    // Root remains until outer server/build cleanup also succeeds; no early removal of a live owner.
    removed = cleanupFailures.length === 0;
  }
  const snapshot = collector.snapshot();
  const published = snapshot.records.filter((record) => record.outcome === "published");
  const last = drainState.last;
  const browserSummary =
    !epochStarted || last === null
      ? null
      : summarizeBrowser(records, last.totals, {
          pendingReceipts: last.pending?.receiptCount ?? 0,
          hidden: last.hidden,
          overflow: last.overflow || laneOverflow,
          socketFailed: last.sockets.failed,
        });
  const reasons = [
    ...(primary === null ? [] : [normalizePerfError(primary, "fixture").code]),
    ...(last === null ? ["missing-injection-or-drain"] : []),
    ...(cleanupFailures.length > 0 ? ["cleanup-failed"] : []),
    ...(browserSummary?.totals.receipts === 0 ? ["missing-receipt"] : []),
  ];
  return {
    fixture: {
      id,
      repeat: options.repeat,
      initialEntries: published[0]?.entries ?? null,
      finalEntries: published.at(-1)?.entries ?? null,
      jsonViewBytes: null,
      node: null,
      host: summarizeHost(snapshot),
      browser: browserSummary,
      retention: null,
      validity: perfValidity(reasons),
    },
    primary,
    cleanupFailures,
    browserEscalated,
    browserIdentity,
    removed,
  };
}

/** Entry is import-safe; fake tests exercise narrow ownership/driver ports without launching an app. */
export async function runBrowserLane(
  options: BrowserOptions,
  overrides: Partial<BrowserLanePorts> = {},
): Promise<PerfResult> {
  const ports: BrowserLanePorts = { ...browserPorts, ...overrides };
  const { checkout, repository } = await ports.paths();
  let cancelCleanup: (() => void) | null = null;
  const scope: CleanupScope = {
    begin() {
      cancelCleanup ??= ports.beginCleanup();
    },
    complete() {
      cancelCleanup?.();
      cancelCleanup = null;
    },
  };
  let runRoot: string | null = null;
  let build: OwnedProcess | null = null;
  let server: OwnedProcess | null = null;
  let primary: unknown = null;
  const cleanupFailures: unknown[] = [];
  const fixtures: PerfFixtureResult[] = [];
  let browserIdentity: PerfIdentity["browser"] = null;
  const cleanup: {
    buildEscalated: boolean;
    serverEscalated: boolean;
    browserEscalated: boolean;
    failures: ReturnType<typeof normalizePerfError>[];
  } = { buildEscalated: false, serverEscalated: false, browserEscalated: false, failures: [] };
  let ownersGone = true;
  const closeServer = async () => {
    const owner = server;
    server = null; // One full TERM/KILL attempt; outer finally must not duplicate it or its failure.
    if (owner === null) return;
    try {
      cleanup.serverEscalated ||= (await ports.cleanupProcess(owner)).escalated;
    } catch (error) {
      ownersGone = false;
      throw error;
    }
  };
  try {
    // Refuse without touching an existing gateway, before discovery/build/preparation.
    await ports.checkPort(CHORD_PORT);
    const binary = await ports.discover();
    // Remember canonical ownership at creation (macOS temp parents may be symlinked).
    runRoot = await realpath(await ports.temporaryRoot());
    if (options.out !== null) await ports.validateOutput(options.out, repository, [runRoot]);
    build = await ports.spawn("build", "vp", ["run", "build"], { cwd: checkout });
    let built = false;
    try {
      await ports.waitExit(build, 300000);
      built = true;
    } finally {
      scope.begin();
      try {
        const owner = build;
        build = null;
        cleanup.buildEscalated = (await ports.cleanupProcess(owner)).escalated;
        if (built) scope.complete();
      } catch (error) {
        cleanupFailures.push(error);
        ownersGone = false;
      }
    }
    if (cleanupFailures.length === 0) {
      const port = await ports.serverPort();
      const origin = `http://127.0.0.1:${port}`;
      server = await ports.spawn(
        "server",
        "vp",
        ["run", "--filter", "@durable-agents/web", "start"],
        { cwd: checkout, env: { ...process.env, HOST: "127.0.0.1", PORT: String(port) } },
      );
      await ports.serverReady(origin, server);
      for (const id of options.fixtures) {
        const executed = await runFixture(
          options,
          id,
          runRoot,
          origin,
          binary,
          ports,
          scope,
          closeServer,
        );
        fixtures.push(executed.fixture);
        browserIdentity = executed.browserIdentity ?? browserIdentity;
        cleanup.browserEscalated ||= executed.browserEscalated;
        cleanupFailures.push(...executed.cleanupFailures);
        ownersGone &&= executed.removed;
        if (executed.primary !== null) {
          primary = executed.primary;
          break;
        }
        if (executed.cleanupFailures.length > 0) break;
        // Reset only between fixtures: terminal cleanup retains its original overall deadline
        // through outer server/build/root cleanup, rather than gaining another 60 seconds.
        if (id !== options.fixtures.at(-1)) scope.complete();
      }
    }
  } catch (error) {
    primary ??= error;
  } finally {
    scope.begin();
    const finish = async () => {
      for (const owner of [build, server]) {
        if (owner === null) continue;
        try {
          const result = await ports.cleanupProcess(owner);
          if (owner.operation === "build") cleanup.buildEscalated ||= result.escalated;
          else cleanup.serverEscalated ||= result.escalated;
        } catch (error) {
          cleanupFailures.push(error);
          ownersGone = false;
        }
      }
      if (runRoot !== null && ownersGone && cleanupFailures.length === 0) {
        const canonical = await realpath(runRoot);
        if (canonical !== resolve(runRoot) || !basename(canonical).startsWith("da-perf-browser-"))
          throw new PerfError(
            "PERF_CLEANUP_FAILED",
            "remove-roots",
            "Refusing changed temporary root",
            { path: runRoot },
          );
        await rm(canonical, { recursive: true, force: true });
      }
    };
    await ports.deadline(finish(), "lane-cleanup", 60000).catch((error) => {
      cleanupFailures.push(error);
      ownersGone = false;
    });
    if (ownersGone && cleanupFailures.length === 0) scope.complete();
  }
  cleanup.failures = cleanupFailures.map((error) => normalizePerfError(error, "cleanup"));
  const failure = aggregatePerfErrors(primary, cleanupFailures);
  let result = assemblePerfResult({
    lane: "browser",
    identity: ports.identity(browserIdentity),
    fixtures,
    cleanup,
    failure,
  });
  if (!result.validity.valid && result.failure === null)
    result = {
      ...result,
      failure: normalizePerfError(
        new PerfError("PERF_INVALID_RUN", "classify", result.validity.reasons.join(", ")),
        "classify",
      ),
    };
  if (options.out !== null)
    await ports.writeOutput(options.out, result, repository, runRoot === null ? [] : [runRoot]);
  return result;
}

async function main(): Promise<void> {
  const options = parseBrowserOptions(process.argv.slice(2));
  const result = await runBrowserLane(options, {
    beginCleanup: createBrowserCleanupGuard(() => {
      console.error(
        JSON.stringify(
          new PerfError(
            "PERF_CLEANUP_FAILED",
            "cleanup-guard",
            "Overall 60000 ms cleanup deadline expired; affected temporary roots retained",
          ).toJSON(),
        ),
      );
      process.exit(1);
    }),
  });
  console.log(formatPerfResult(result));
  if (!result.validity.valid) {
    console.error(
      JSON.stringify(
        result.failure ??
          new PerfError(
            "PERF_INVALID_RUN",
            "classify",
            result.validity.reasons.join(", "),
          ).toJSON(),
      ),
    );
    process.exitCode = 1;
  }
}
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(JSON.stringify(normalizePerfError(error, "browser-lane")));
    process.exitCode = 1;
  }
}
