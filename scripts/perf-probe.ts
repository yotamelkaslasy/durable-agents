/** Dependency-free page instrumentation. This file never connects a socket or launches a browser. */
import { PerfError } from "./perf-report.ts";
export type PerfProbeMode = "begin" | "read" | "end";
export type PerfProbeOutcome = "settled" | "no-dom" | "settle-timeout" | "end-pending";
export interface PerfProbeRecord {
  sequence: number;
  firstReceiptMs: number;
  lastReceiptMs: number;
  endedMs: number;
  receiptCount: number;
  mutationCount: number;
  outcome: PerfProbeOutcome;
}
export interface PerfProbeTotals {
  receipts: number;
  completedReceipts: number;
  completedBursts: number;
  settledBursts: number;
  noDomBursts: number;
  settleTimeoutBursts: number;
  endPendingBursts: number;
}
export interface PerfProbeDrain {
  records: PerfProbeRecord[];
  totals: PerfProbeTotals;
  pending: null | { firstReceiptMs: number; lastReceiptMs: number; receiptCount: number };
  phase: "startup" | "measuring" | "ended";
  quietCallbacks: number;
  sockets: { opens: number; errors: number; closes: number; failed: boolean };
  hidden: boolean;
  overflow: boolean;
}
interface ProbeSocket {
  addEventListener(type: string, listener: () => void): void;
}
interface ProbeObserver {
  observe(target: object, options: Record<string, boolean>): void;
  takeRecords(): readonly object[];
  disconnect(): void;
}
/** Minimal structural browser port also used by the controlled-clock tests. */
export interface PerfProbePage {
  performance: { now(): number };
  location: { href: string };
  document: { hidden: boolean; addEventListener(type: string, listener: () => void): void };
  WebSocket: new (url: string | URL, protocols?: string | string[]) => ProbeSocket;
  MutationObserver: new (callback: (records: readonly object[]) => void) => ProbeObserver;
  requestAnimationFrame(callback: () => void): number;
  cancelAnimationFrame(id: number): void;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(id: number): void;
  __daPerfDrain?: (mode?: PerfProbeMode) => PerfProbeDrain;
}

/** Self-contained: its source is evaluated before any application script. */
export function installPerfProbe(page: PerfProbePage, chordEndpoint: string): void {
  if (page.__daPerfDrain) throw new Error("PERF_PROBE_UNSUPPORTED: duplicate injection");
  const endpoint = new URL(chordEndpoint, page.location.href).href;
  const NativeSocket = page.WebSocket;
  let phase: PerfProbeDrain["phase"] = "startup";
  let records: PerfProbeRecord[] = [];
  const emptyTotals = (): PerfProbeTotals => ({
    receipts: 0,
    completedReceipts: 0,
    completedBursts: 0,
    settledBursts: 0,
    noDomBursts: 0,
    settleTimeoutBursts: 0,
    endPendingBursts: 0,
  });
  let totals = emptyTotals();
  let sockets = { opens: 0, errors: 0, closes: 0, failed: false };
  let hidden = page.document.hidden;
  let overflow = false;
  let quietCallbacks = 0;
  let sequence = 0;
  let pending: null | Omit<PerfProbeRecord, "endedMs" | "outcome"> = null;
  let timers: number[] = [];
  let frame = 0;
  const cancelTimers = () => {
    for (const timer of timers) page.clearTimeout(timer);
    timers = [];
  };
  const finish = (outcome: PerfProbeOutcome, now: number) => {
    if (!pending) return;
    const record = { ...pending, endedMs: now, outcome };
    pending = null;
    cancelTimers();
    totals.completedReceipts += record.receiptCount;
    totals.completedBursts++;
    switch (outcome) {
      case "settled":
        totals.settledBursts++;
        break;
      case "no-dom":
        totals.noDomBursts++;
        break;
      case "settle-timeout":
        totals.settleTimeoutBursts++;
        break;
      case "end-pending":
        totals.endPendingBursts++;
        break;
      default: {
        const unreachable: never = outcome;
        throw new Error(String(unreachable));
      }
    }
    if (records.length < 4096) records.push(record);
    else overflow = true;
  };
  const deadline = (now: number) => {
    if (!pending) return;
    const age = now - pending.firstReceiptMs;
    if (pending.mutationCount === 0 && age >= 2000) finish("no-dom", now);
    else if (age >= 10000) finish("settle-timeout", now);
  };
  const mutations = (batch: readonly object[]) => {
    if (phase === "ended") return;
    deadline(page.performance.now());
    if (batch.length) {
      quietCallbacks = 0;
      if (pending) pending.mutationCount += batch.length;
    }
  };
  const observer = new page.MutationObserver(mutations);
  observer.observe(page.document, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  const receipt = () => {
    if (phase === "ended") return;
    const now = page.performance.now();
    deadline(now);
    // Consume already-queued document work before opening a new burst.
    mutations(observer.takeRecords());
    quietCallbacks = 0;
    totals.receipts++;
    if (pending) {
      pending.lastReceiptMs = now;
      pending.receiptCount++;
    } else {
      pending = {
        sequence: ++sequence,
        firstReceiptMs: now,
        lastReceiptMs: now,
        receiptCount: 1,
        mutationCount: 0,
      };
      timers = [
        page.setTimeout(() => deadline(page.performance.now()), 2000),
        page.setTimeout(() => deadline(page.performance.now()), 10000),
      ];
    }
  };
  page.WebSocket = class extends NativeSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      if (new URL(String(url), page.location.href).href !== endpoint) return;
      // Native dispatch is untouched: app onmessage and listener consumers get the original event once.
      this.addEventListener("message", receipt);
      for (const [event, counter] of [
        ["open", "opens"],
        ["error", "errors"],
        ["close", "closes"],
      ] as const) {
        this.addEventListener(event, () => {
          if (phase === "ended") return;
          sockets[counter]++;
          if (event !== "open") sockets.failed = true;
        });
      }
    }
  };
  page.document.addEventListener("visibilitychange", () => {
    if (phase !== "ended" && page.document.hidden) hidden = true;
  });
  const tick = () => {
    if (phase === "ended") return;
    const batch = observer.takeRecords();
    mutations(batch);
    const now = page.performance.now();
    deadline(now);
    if (!batch.length) quietCallbacks = Math.min(2, quietCallbacks + 1);
    if (pending && pending.mutationCount > 0 && quietCallbacks === 2) finish("settled", now);
    frame = page.requestAnimationFrame(tick);
  };
  frame = page.requestAnimationFrame(tick);
  page.__daPerfDrain = (mode = "read") => {
    if (mode !== "begin" && mode !== "read" && mode !== "end")
      throw new Error("PERF_PROBE_UNSUPPORTED: invalid drain mode");
    if (mode === "begin") {
      if (phase !== "startup") throw new Error("PERF_PROBE_UNSUPPORTED: begin is allowed once");
      cancelTimers();
      observer.takeRecords();
      records = [];
      pending = null;
      sequence = 0;
      totals = emptyTotals();
      sockets = { opens: 0, errors: 0, closes: 0, failed: false };
      hidden = page.document.hidden;
      overflow = false;
      quietCallbacks = 0;
      phase = "measuring";
    } else if (mode === "end" && phase !== "ended") {
      mutations(observer.takeRecords());
      deadline(page.performance.now());
      finish("end-pending", page.performance.now());
      phase = "ended";
      cancelTimers();
      page.cancelAnimationFrame(frame);
      observer.disconnect();
    }
    const result: PerfProbeDrain = {
      records,
      totals: { ...totals },
      pending: pending
        ? {
            firstReceiptMs: pending.firstReceiptMs,
            lastReceiptMs: pending.lastReceiptMs,
            receiptCount: pending.receiptCount,
          }
        : null,
      phase,
      quietCallbacks,
      sockets: { ...sockets },
      hidden,
      overflow,
    };
    records = [];
    return result;
  };
}

export function createPerfProbeSource(chordEndpoint: string): string {
  return `(${installPerfProbe.toString()})(globalThis, ${JSON.stringify(chordEndpoint)});`;
}

/** Exercise native socket/event/observer/frame capabilities against this run's owned endpoint.
 * Close CONNECTING synchronously, before yielding: no follow, application feed or network message.
 * The isolated probe lives only inside this expression, without another production page global.
 */
export function createPerfProbeSmokeSource(chordEndpoint: string): string {
  return `(async () => {
    if (typeof WebSocket !== 'function' || typeof MutationObserver !== 'function' ||
        typeof requestAnimationFrame !== 'function' || typeof cancelAnimationFrame !== 'function' ||
        typeof EventTarget !== 'function' || typeof MessageEvent !== 'function') {
      throw new Error('Required socket/event/observer/frame capability is absent');
    }
    const doc = document.implementation.createHTMLDocument('');
    const endpoint = ${JSON.stringify(chordEndpoint)};
    const page = {
      performance, location, document: doc, WebSocket, MutationObserver,
      requestAnimationFrame: requestAnimationFrame.bind(globalThis),
      cancelAnimationFrame: cancelAnimationFrame.bind(globalThis),
      setTimeout: setTimeout.bind(globalThis), clearTimeout: clearTimeout.bind(globalThis)
    };
    (${installPerfProbe.toString()})(page, endpoint);
    let smokeFrame = 0, smokeTimeout = 0, socket = null;
    try {
      if (page.__daPerfDrain().phase !== 'startup') throw new Error('Missing startup injection');
      page.__daPerfDrain('begin');
      socket = new page.WebSocket(endpoint);
      const original = new MessageEvent('message', { data: 'probe-smoke' });
      let listeners = 0, properties = 0;
      const delivered = event => {
        if (event !== original || page.__daPerfDrain().totals.receipts !== 1)
          throw new Error('Receipt ordering or original event identity is unsupported');
      };
      socket.onmessage = event => { delivered(event); properties++; };
      socket.addEventListener('message', event => { delivered(event); listeners++; });
      socket.dispatchEvent(original);
      socket.close();
      socket = null;
      doc.body.appendChild(doc.createTextNode('probe-smoke'));
      await new Promise((resolve, reject) => {
        smokeTimeout = setTimeout(() => reject(new Error('Observer/frame smoke deadline')), 2000);
        let count = 0;
        const frame = () => {
          if (++count < 3) smokeFrame = requestAnimationFrame(frame);
          else resolve();
        };
        smokeFrame = requestAnimationFrame(frame);
      });
      const drain = page.__daPerfDrain();
      if (listeners !== 1 || properties !== 1 || drain.pending !== null ||
          drain.quietCallbacks !== 2 || drain.totals.settledBursts !== 1 ||
          drain.records.length !== 1 || drain.records[0].mutationCount < 1)
        throw new Error('Observer/frame or socket dispatch smoke failed');
      return true;
    } finally {
      clearTimeout(smokeTimeout);
      cancelAnimationFrame(smokeFrame);
      try { if (socket !== null) socket.close(); }
      finally { page.__daPerfDrain('end'); }
    }
  })()`;
}

/** CDP result is untrusted JSON; validate shape and per-drain conservation before using it. */
export function parsePerfProbeDrain(value: unknown): PerfProbeDrain {
  const fail = (field: string): never => {
    throw new PerfError(
      "PERF_CDP_FAILED",
      "probe-drain",
      `Malformed __daPerfDrain result at ${field}`,
      { field },
    );
  };
  const object = (v: unknown, field: string): Record<string, unknown> => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail(field);
    return v as Record<string, unknown>;
  };
  const number = (v: unknown, field: string, integer = false): number => {
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      v < 0 ||
      (integer && !Number.isSafeInteger(v))
    )
      return fail(field);
    return v;
  };
  const bool = (v: unknown, field: string): boolean => (typeof v === "boolean" ? v : fail(field));
  const root = object(value, "result");
  const t = object(root.totals, "totals");
  const totals: PerfProbeTotals = {
    receipts: number(t.receipts, "totals.receipts", true),
    completedReceipts: number(t.completedReceipts, "totals.completedReceipts", true),
    completedBursts: number(t.completedBursts, "totals.completedBursts", true),
    settledBursts: number(t.settledBursts, "totals.settledBursts", true),
    noDomBursts: number(t.noDomBursts, "totals.noDomBursts", true),
    settleTimeoutBursts: number(t.settleTimeoutBursts, "totals.settleTimeoutBursts", true),
    endPendingBursts: number(t.endPendingBursts, "totals.endPendingBursts", true),
  };
  if (!Array.isArray(root.records) || root.records.length > 4096) return fail("records");
  const records = root.records.map((raw: unknown, index: number): PerfProbeRecord => {
    const r = object(raw, `records[${index}]`);
    const sequence = number(r.sequence, "record.sequence", true);
    const firstReceiptMs = number(r.firstReceiptMs, "record.firstReceiptMs");
    const lastReceiptMs = number(r.lastReceiptMs, "record.lastReceiptMs");
    const endedMs = number(r.endedMs, "record.endedMs");
    const receiptCount = number(r.receiptCount, "record.receiptCount", true);
    const mutationCount = number(r.mutationCount, "record.mutationCount", true);
    const outcome = r.outcome;
    if (!sequence || !receiptCount || firstReceiptMs > lastReceiptMs || lastReceiptMs > endedMs)
      return fail("record.order");
    if (
      outcome !== "settled" &&
      outcome !== "no-dom" &&
      outcome !== "settle-timeout" &&
      outcome !== "end-pending"
    )
      return fail("record.outcome");
    if (
      (outcome === "no-dom" && mutationCount !== 0) ||
      ((outcome === "settled" || outcome === "settle-timeout") && mutationCount === 0)
    )
      return fail("record.mutationCount");
    return {
      sequence,
      firstReceiptMs,
      lastReceiptMs,
      endedMs,
      receiptCount,
      mutationCount,
      outcome,
    };
  });
  let pending: PerfProbeDrain["pending"] = null;
  if (root.pending !== null) {
    const p = object(root.pending, "pending");
    pending = {
      firstReceiptMs: number(p.firstReceiptMs, "pending.firstReceiptMs"),
      lastReceiptMs: number(p.lastReceiptMs, "pending.lastReceiptMs"),
      receiptCount: number(p.receiptCount, "pending.receiptCount", true),
    };
    if (!pending.receiptCount || pending.firstReceiptMs > pending.lastReceiptMs)
      return fail("pending.order");
  }
  const phase = root.phase;
  if (phase !== "startup" && phase !== "measuring" && phase !== "ended") return fail("phase");
  if (phase === "ended" && pending) return fail("pending.ended");
  const quietCallbacks = number(root.quietCallbacks, "quietCallbacks", true);
  if (quietCallbacks > 2) return fail("quietCallbacks");
  const s = object(root.sockets, "sockets");
  const sockets = {
    opens: number(s.opens, "sockets.opens", true),
    errors: number(s.errors, "sockets.errors", true),
    closes: number(s.closes, "sockets.closes", true),
    failed: bool(s.failed, "sockets.failed"),
  };
  if ((sockets.errors || sockets.closes) && !sockets.failed) return fail("sockets.failed");
  if (
    totals.receipts !== totals.completedReceipts + (pending?.receiptCount ?? 0) ||
    totals.completedBursts !==
      totals.settledBursts +
        totals.noDomBursts +
        totals.settleTimeoutBursts +
        totals.endPendingBursts
  )
    return fail("totals.conservation");
  for (let i = 1; i < records.length; i++)
    if (records[i]!.sequence !== records[i - 1]!.sequence + 1) return fail("records.sequence");
  if (
    records.reduce((sum, record) => sum + record.receiptCount, 0) > totals.completedReceipts ||
    records.some((record) => record.sequence > totals.completedBursts)
  )
    return fail("records.conservation");
  return {
    records,
    totals,
    pending,
    phase,
    quietCallbacks,
    sockets,
    hidden: bool(root.hidden, "hidden"),
    overflow: bool(root.overflow, "overflow"),
  };
}
