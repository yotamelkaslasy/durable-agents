import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import {
  createPerfProbeSmokeSource,
  createPerfProbeSource,
  installPerfProbe,
  parsePerfProbeDrain,
  type PerfProbeDrain,
  type PerfProbePage,
  type PerfProbeRecord,
} from "./perf-probe.ts";

const ENDPOINT = "ws://127.0.0.1:4242/chord";

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  private handler: ((event: Event) => void) | null = null;
  constructor(
    readonly url: string | URL,
    readonly protocols?: string | string[],
  ) {
    super();
  }
  set onmessage(handler: ((event: Event) => void) | null) {
    if (this.handler) this.removeEventListener("message", this.handler);
    this.handler = handler;
    if (handler) this.addEventListener("message", handler);
  }
  get onmessage() {
    return this.handler;
  }
}

function harness(injected = false) {
  let now = 0;
  let serial = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const frames = new Map<number, () => void>();
  const doc = new (class extends EventTarget {
    hidden = false;
  })();
  const observers: Observer[] = [];
  class Observer {
    queued: object[] = [];
    disconnected = false;
    observed: object | null = null;
    options: Record<string, boolean> = {};
    constructor(readonly callback: (records: readonly object[]) => void) {
      observers.push(this);
    }
    observe(target: object, options: Record<string, boolean>) {
      this.observed = target;
      this.options = options;
    }
    takeRecords() {
      const batch = this.queued;
      this.queued = [];
      return batch;
    }
    disconnect() {
      this.disconnected = true;
      this.queued = [];
    }
    flush() {
      this.callback(this.takeRecords());
    }
  }
  const page: PerfProbePage = {
    performance: { now: () => now },
    location: { href: "http://127.0.0.1:8080/session/test" },
    document: doc,
    WebSocket: FakeSocket,
    MutationObserver: Observer,
    requestAnimationFrame(callback) {
      const id = ++serial;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    setTimeout(callback, ms) {
      const id = ++serial;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
  };
  if (injected)
    runInNewContext(createPerfProbeSource(ENDPOINT), { ...page, URL, globalThis: page });
  else installPerfProbe(page, ENDPOINT);
  const drain = (mode?: "begin" | "read" | "end") => parsePerfProbeDrain(page.__daPerfDrain!(mode));
  const socket = (url = ENDPOINT) => new page.WebSocket(url) as FakeSocket;
  const due = () => {
    for (;;) {
      const next = [...timers]
        .filter(([, timer]) => timer.at <= now)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]);
      next[1].callback();
    }
  };
  const at = (ms: number, runTimers = true) => {
    assert.ok(ms >= now);
    now = ms;
    if (runTimers) due();
  };
  const frame = (ms: number, runTimers = true) => {
    at(ms, runTimers);
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback();
  };
  const mutate = (count = 1, deliver = true) => {
    observers[0]!.queued.push(...Array.from({ length: count }, () => ({})));
    if (deliver) observers[0]!.flush();
  };
  return {
    page,
    doc,
    socket,
    at,
    frame,
    drain,
    mutate,
    timers,
    frames,
    observer: () => observers[0]!,
    now: () => now,
  };
}

function conserve(records: PerfProbeRecord[], drain: PerfProbeDrain) {
  assert.equal(
    drain.totals.receipts,
    drain.totals.completedReceipts + (drain.pending?.receiptCount ?? 0),
  );
  assert.equal(
    drain.totals.completedBursts,
    drain.totals.settledBursts +
      drain.totals.noDomBursts +
      drain.totals.settleTimeoutBursts +
      drain.totals.endPendingBursts,
  );
  assert.equal(
    records.reduce((sum, r) => sum + r.receiptCount, 0),
    drain.totals.completedReceipts,
  );
  assert.deepEqual(
    records.map((r) => r.sequence),
    Array.from({ length: records.length }, (_, i) => i + 1),
  );
}

test("injection is standalone and observes document before documentElement exists", () => {
  const h = harness(true);
  assert.equal(h.observer().observed, h.doc);
  // Options cross the VM realm; compare own fields, not that realm's Object prototype.
  assert.deepEqual(
    { ...h.observer().options },
    { subtree: true, childList: true, characterData: true, attributes: true },
  );
  assert.equal(h.drain().phase, "startup");
  assert.equal(h.drain("begin").phase, "measuring");
  assert.throws(() => h.drain("begin"), /begin is allowed once/);
});

test("socket listener runs before both untouched app delivery forms, exactly once for original event", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  assert.ok(socket instanceof FakeSocket);
  assert.equal((h.page.WebSocket as typeof FakeSocket).OPEN, 1);
  const original = new MessageEvent("message", { data: "unchanged" });
  const seen: Event[] = [];
  socket.onmessage = (event) => {
    assert.equal(h.drain().totals.receipts, 1);
    seen.push(event);
  };
  socket.addEventListener("message", (event) => {
    assert.equal(h.drain().totals.receipts, 1);
    seen.push(event);
  });
  socket.dispatchEvent(original);
  assert.deepEqual(seen, [original, original]);
  assert.equal(h.drain().pending?.receiptCount, 1);
  h.socket("ws://127.0.0.1:4242/other").dispatchEvent(new MessageEvent("message"));
  h.socket("ws://localhost:4242/chord").dispatchEvent(new MessageEvent("message"));
  h.socket("ws://127.0.0.1:4242/chord?other=1").dispatchEvent(new MessageEvent("message"));
  assert.equal(h.drain().totals.receipts, 1);
});

test("startup delayed follow/render is observable; begin clears startup state and old timers", () => {
  const h = harness();
  const socket = h.socket();
  h.frame(10);
  h.frame(20);
  assert.equal(h.drain().quietCallbacks, 2);
  socket.dispatchEvent(new MessageEvent("message"));
  h.at(150);
  h.mutate(3);
  assert.notEqual(h.drain().pending, null);
  h.frame(160);
  assert.equal(h.drain().quietCallbacks, 1);
  h.frame(180);
  const startup = h.drain();
  assert.equal(startup.records[0]?.outcome, "settled");
  assert.equal(startup.quietCallbacks, 2);
  socket.dispatchEvent(new Event("error"));
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  h.doc.hidden = false;
  socket.dispatchEvent(new MessageEvent("message"));
  assert.equal(h.timers.size, 2);
  const epoch = h.drain("begin");
  assert.equal(epoch.totals.receipts, 0);
  assert.equal(epoch.pending, null);
  assert.equal(epoch.records.length, 0);
  assert.equal(epoch.sockets.failed, false);
  assert.equal(epoch.hidden, false);
  assert.equal(epoch.quietCallbacks, 0);
  assert.equal(h.timers.size, 0);
  h.at(20000);
  assert.equal(h.drain().totals.completedBursts, 0);
});

test("observer callback and takeRecords count each mutation once and reset quiet2", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  socket.dispatchEvent(new MessageEvent("message"));
  h.mutate(2);
  h.frame(10);
  assert.equal(h.drain().quietCallbacks, 1);
  h.mutate(3, false);
  h.frame(20);
  assert.equal(h.drain().quietCallbacks, 0);
  h.observer().flush(); // Empty delivery of the already-consumed queue must not reset quiet.
  h.frame(30);
  assert.notEqual(h.drain().pending, null);
  h.frame(40);
  const result = h.drain();
  assert.equal(result.records[0]?.mutationCount, 5);
  assert.equal(result.records[0]?.endedMs, 40);
  assert.equal(result.records[0]?.outcome, "settled");
  assert.equal(h.timers.size, 0);
});

test("queued mutations before first receipt do not belong to that burst", () => {
  const h = harness();
  h.drain("begin");
  h.mutate(2, false);
  h.socket().dispatchEvent(new MessageEvent("message"));
  h.frame(10);
  h.frame(20);
  assert.notEqual(h.drain().pending, null);
  h.at(2000);
  assert.equal(h.drain().records[0]?.outcome, "no-dom");
});

test("overlap preserves first receipt and mutations across drains, unlike diagnostic latest timing", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  const all: PerfProbeRecord[] = [];
  socket.dispatchEvent(new MessageEvent("message"));
  h.mutate();
  h.at(90);
  socket.dispatchEvent(new MessageEvent("message"));
  const middle = h.drain();
  assert.equal(middle.pending?.firstReceiptMs, 0);
  assert.equal(middle.pending.lastReceiptMs, 90);
  conserve(all, middle);
  h.frame(100);
  h.frame(150);
  let result = h.drain();
  all.push(...result.records);
  assert.equal(all[0]!.endedMs - all[0]!.firstReceiptMs, 150);
  assert.equal(all[0]!.endedMs - all[0]!.lastReceiptMs, 60);
  conserve(all, result);
  h.at(200);
  socket.dispatchEvent(new MessageEvent("message"));
  h.mutate();
  h.frame(250);
  h.frame(300);
  result = h.drain();
  all.push(...result.records);
  assert.equal(all[1]!.endedMs - all[1]!.firstReceiptMs, 100);
  assert.equal(all[1]!.endedMs - all[1]!.lastReceiptMs, 100);
  conserve(all, result); // Smaller latest=60 accompanied the larger first interval=150, not a win.
  assert.deepEqual(h.drain().records, []);
  assert.equal(h.drain().totals.receipts, 3);
});

test("no-dom deadline is first-receipt anchored and checked by messages, frames and timers", () => {
  for (const boundary of ["message", "frame", "timer"] as const) {
    const h = harness();
    h.drain("begin");
    const socket = h.socket();
    socket.dispatchEvent(new MessageEvent("message"));
    h.at(1999);
    socket.dispatchEvent(new MessageEvent("message"));
    assert.equal(h.drain().pending?.receiptCount, 2);
    h.at(2000, false);
    if (boundary === "message") socket.dispatchEvent(new MessageEvent("message"));
    else if (boundary === "frame") h.frame(2000, false);
    else h.at(2000);
    const result = h.drain();
    assert.equal(result.records.length, 1);
    assert.equal(result.records[0]?.outcome, "no-dom");
    assert.equal(result.records[0]?.receiptCount, 2);
    assert.equal(result.records[0]?.endedMs, 2000);
    assert.equal(result.pending?.receiptCount ?? 0, boundary === "message" ? 1 : 0);
    h.drain("end");
  }
});

test("mutation exactly at no-dom deadline is late, not a reset or a settled sample", () => {
  const h = harness();
  h.drain("begin");
  h.socket().dispatchEvent(new MessageEvent("message"));
  h.at(2000, false);
  h.mutate();
  const result = h.drain();
  assert.equal(result.records[0]?.outcome, "no-dom");
  assert.equal(result.records[0]?.mutationCount, 0);
});

test("mutating burst uses fixed ten-second deadline; terminal transition wins over quiet frame", () => {
  for (const boundary of ["message", "frame", "timer"] as const) {
    const h = harness();
    h.drain("begin");
    const socket = h.socket();
    socket.dispatchEvent(new MessageEvent("message"));
    h.mutate();
    h.at(2000);
    assert.equal(h.drain().records.length, 0);
    h.at(9999);
    socket.dispatchEvent(new MessageEvent("message"));
    h.frame(9999);
    h.at(10000, false);
    if (boundary === "message") socket.dispatchEvent(new MessageEvent("message"));
    else if (boundary === "frame") h.frame(10000, false);
    else h.at(10000);
    const result = h.drain();
    assert.equal(result.records[0]?.outcome, "settle-timeout");
    assert.equal(result.records[0]?.receiptCount, 2);
    assert.equal(result.records[0]?.firstReceiptMs, 0);
    assert.equal(result.totals.settledBursts, 0);
    h.drain("end");
  }
});

test("all outcomes preserve cumulative conservation through drains and idempotent forced end", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  const all: PerfProbeRecord[] = [];
  socket.dispatchEvent(new MessageEvent("message"));
  h.mutate();
  h.frame(10);
  h.frame(20);
  let result = h.drain();
  all.push(...result.records);
  conserve(all, result);
  h.at(30);
  socket.dispatchEvent(new MessageEvent("message"));
  h.at(2030);
  result = h.drain();
  all.push(...result.records);
  conserve(all, result);
  socket.dispatchEvent(new MessageEvent("message"));
  h.mutate();
  h.at(12030);
  result = h.drain();
  all.push(...result.records);
  conserve(all, result);
  socket.dispatchEvent(new MessageEvent("message"));
  h.at(12031);
  socket.dispatchEvent(new MessageEvent("message"));
  const lateTimer = [...h.timers.values()][0]!.callback;
  const lateFrame = [...h.frames.values()][0]!;
  result = h.drain("end");
  all.push(...result.records);
  conserve(all, result);
  assert.deepEqual(
    all.map((r) => r.outcome),
    ["settled", "no-dom", "settle-timeout", "end-pending"],
  );
  assert.equal(result.phase, "ended");
  assert.equal(result.pending, null);
  assert.equal(h.timers.size, 0);
  assert.equal(h.frames.size, 0);
  assert.equal(h.observer().disconnected, true);
  socket.dispatchEvent(new Event("error"));
  socket.dispatchEvent(new Event("close"));
  socket.dispatchEvent(new MessageEvent("message"));
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  lateTimer();
  lateFrame();
  h.observer().callback([{}]);
  const after = h.drain("end");
  assert.deepEqual(after, { ...result, records: [] });
  assert.deepEqual(h.drain(), after);
  assert.throws(() => h.drain("begin"), /begin is allowed once/);
});

test("socket failures, hidden intervals and overflow are sticky; ordinary reads and recovery never reset them", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  socket.dispatchEvent(new Event("open"));
  socket.dispatchEvent(new Event("error"));
  socket.dispatchEvent(new Event("close"));
  socket.dispatchEvent(new Event("open"));
  h.doc.hidden = true;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  h.doc.hidden = false;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  const first = h.drain();
  assert.deepEqual(first.sockets, { opens: 2, errors: 1, closes: 1, failed: true });
  assert.equal(first.hidden, true);
  assert.deepEqual(h.drain().sockets, first.sockets);
  for (let i = 0; i < 4097; i++) {
    socket.dispatchEvent(new MessageEvent("message"));
    h.at((i + 1) * 2000);
  }
  const overflow = h.drain();
  assert.equal(overflow.records.length, 4096);
  assert.equal(overflow.overflow, true);
  assert.equal(overflow.totals.completedBursts, 4097);
  assert.equal(overflow.totals.completedReceipts, 4097);
  assert.equal(h.drain().overflow, true);
});

test("page queue bound is retained records, not lifetime bursts when regularly drained", () => {
  const h = harness();
  h.drain("begin");
  const socket = h.socket();
  for (let i = 0; i < 4100; i++) {
    socket.dispatchEvent(new MessageEvent("message"));
    h.at((i + 1) * 2000);
    const result = h.drain();
    assert.equal(result.records[0]?.sequence, i + 1);
    assert.equal(result.overflow, false);
  }
});

test("begin initializes hidden from current visibility, including hidden initial page", () => {
  const h = harness();
  h.doc.hidden = true;
  assert.equal(h.drain("begin").hidden, true);
  h.doc.hidden = false;
  h.doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.drain().hidden, true);
});

test("CDP JSON boundary rejects malformed values, non-finite times, illegal counters and conservation", () => {
  const h = harness();
  h.drain("begin");
  h.socket().dispatchEvent(new MessageEvent("message"));
  h.mutate();
  h.frame(10);
  h.frame(20);
  const valid = h.drain();
  assert.deepEqual(parsePerfProbeDrain(JSON.parse(JSON.stringify(valid))), valid);
  for (const edit of [
    (r: any) => {
      r.phase = "unknown";
    },
    (r: any) => {
      r.records = null;
    },
    (r: any) => {
      r.records[0].sequence = 0;
    },
    (r: any) => {
      r.records[0].endedMs = Infinity;
    },
    (r: any) => {
      r.records[0].firstReceiptMs = -1;
    },
    (r: any) => {
      r.records[0].lastReceiptMs = 99;
    },
    (r: any) => {
      r.records[0].receiptCount = 0;
    },
    (r: any) => {
      r.records[0].mutationCount = 0;
    },
    (r: any) => {
      r.records[0].outcome = "no-dom";
    },
    (r: any) => {
      r.records[0].outcome = "painted";
    },
    (r: any) => {
      r.totals.receipts = 2;
    },
    (r: any) => {
      r.totals.completedBursts = 2;
    },
    (r: any) => {
      r.sockets.errors = 1;
    },
    (r: any) => {
      r.quietCallbacks = 3;
    },
    (r: any) => {
      r.hidden = undefined;
    },
    (r: any) => {
      r.pending = {};
    },
    (r: any) => {
      r.totals.receipts = 1.5;
    },
  ]) {
    const invalid = structuredClone(valid);
    edit(invalid);
    assert.throws(
      () => parsePerfProbeDrain(invalid),
      (error) => error instanceof Error && "code" in error && error.code === "PERF_CDP_FAILED",
    );
  }
  for (const invalid of [null, undefined, [], 1, "not-json"])
    assert.throws(() => parsePerfProbeDrain(invalid));
});

function controlledSmoke() {
  let serial = 0;
  let constructed = 0,
    closed = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { run: () => void; ms: number }>();
  const observers: Observer[] = [];
  const document = new (class extends EventTarget {
    hidden = false;
    body = { appendChild: () => observers[0]!.queued.push({}) };
    createTextNode() {
      return {};
    }
    implementation = { createHTMLDocument: () => this };
  })();
  class Observer {
    queued: object[] = [];
    disconnected = false;
    constructor(readonly callback: (records: object[]) => void) {
      observers.push(this);
    }
    observe() {}
    takeRecords() {
      const batch = this.queued;
      this.queued = [];
      return batch;
    }
    disconnect() {
      this.disconnected = true;
      this.queued = [];
    }
  }
  const sandbox = {
    WebSocket: class extends FakeSocket {
      constructor(url: string) {
        super(url);
        assert.equal(url, ENDPOINT);
        constructed++;
      }
      close() {
        closed++;
        this.dispatchEvent(new Event("close"));
      }
    },
    MutationObserver: Observer,
    EventTarget,
    MessageEvent,
    URL,
    document,
    performance: { now: () => 0 },
    location: { href: "http://127.0.0.1/" },
    requestAnimationFrame(callback: () => void) {
      const id = ++serial;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id);
    },
    setTimeout(run: () => void, ms: number) {
      const id = ++serial;
      timers.set(id, { run, ms });
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  };
  return {
    sandbox,
    frames,
    timers,
    observers,
    counts: () => ({ constructed, closed }),
    frame() {
      const observer = observers[0]!;
      const batch = observer.takeRecords();
      if (batch.length) observer.callback(batch);
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback();
    },
  };
}

test("smoke frame deadline cancels its own queued rAF, probe rAF, timers and observer", async () => {
  const h = controlledSmoke();
  const pending = runInNewContext(createPerfProbeSmokeSource(ENDPOINT), h.sandbox);
  const rejected = assert.rejects(pending, /Observer\/frame smoke deadline/);
  assert.deepEqual(h.counts(), { constructed: 1, closed: 1 });
  assert.equal(h.frames.size, 2); // Probe tick and the independent smoke capability callback.
  for (const [id, timer] of [...h.timers])
    if (timer.ms === 2000) {
      h.timers.delete(id);
      timer.run();
    }
  await rejected;
  assert.equal(h.frames.size, 0);
  assert.equal(h.timers.size, 0);
  assert.equal(h.observers[0]!.disconnected, true);
});

test("smoke actually detects unusable native constructor and native onmessage delivery", async () => {
  const constructor = controlledSmoke();
  await assert.rejects(
    runInNewContext(createPerfProbeSmokeSource(ENDPOINT), {
      ...constructor.sandbox,
      WebSocket: class {
        constructor() {
          throw new Error("native constructor unsupported");
        }
      },
    }),
    /native constructor unsupported/,
  );
  assert.equal(constructor.frames.size, 0);
  assert.equal(constructor.timers.size, 0);
  assert.equal(constructor.observers[0]!.disconnected, true);
  const delivery = controlledSmoke();
  class BrokenOnMessage extends delivery.sandbox.WebSocket {
    override set onmessage(_handler: ((event: Event) => void) | null) {
      /* Simulate missing native property delivery. */
    }
  }
  const rejected = assert.rejects(
    runInNewContext(createPerfProbeSmokeSource(ENDPOINT), {
      ...delivery.sandbox,
      WebSocket: BrokenOnMessage,
    }),
    /Observer\/frame or socket dispatch smoke failed/,
  );
  delivery.frame();
  delivery.frame();
  delivery.frame();
  await rejected;
  assert.deepEqual(delivery.counts(), { constructed: 1, closed: 1 });
  assert.equal(delivery.frames.size, 0);
  assert.equal(delivery.timers.size, 0);
});

test("capability smoke subclasses native WebSocket, delivers both original-event forms and closes CONNECTING before yielding", async () => {
  let nativeConstructions = 0;
  let nativeCloses = 0;
  const observers: { queued: object[]; callback: (records: object[]) => void }[] = [];
  const document = new (class extends EventTarget {
    hidden = false;
    body = {
      appendChild: (_node: object) => {
        observers[0]!.queued.push({});
      },
    };
    createTextNode() {
      return {};
    }
    implementation = { createHTMLDocument: () => this };
  })();
  class Observer {
    queued: object[] = [];
    constructor(readonly callback: (records: object[]) => void) {
      observers.push(this);
    }
    observe() {}
    takeRecords() {
      const batch = this.queued;
      this.queued = [];
      return batch;
    }
    disconnect() {}
  }
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let serial = 0;
  const frames = new Map<number, ReturnType<typeof setImmediate>>();
  const sandbox = {
    WebSocket: class extends FakeSocket {
      readyState = 0;
      constructor(url: string) {
        super(url);
        assert.equal(url, ENDPOINT);
        nativeConstructions++;
      }
      close() {
        assert.equal(this.readyState, 0);
        this.readyState = 3;
        nativeCloses++;
        this.dispatchEvent(new Event("close"));
      }
    },
    MutationObserver: Observer,
    EventTarget,
    MessageEvent,
    URL,
    document,
    performance: { now: () => performance.now() },
    location: { href: "http://127.0.0.1/" },
    requestAnimationFrame(callback: () => void) {
      const id = ++serial;
      frames.set(
        id,
        setImmediate(() => {
          frames.delete(id);
          const observer = observers[0]!;
          const records = observer.queued;
          observer.queued = [];
          if (records.length) observer.callback(records);
          callback();
        }),
      );
      return id;
    },
    cancelAnimationFrame(id: number) {
      const timer = frames.get(id);
      if (timer) clearImmediate(timer);
      frames.delete(id);
    },
    setTimeout(callback: () => void, ms: number) {
      const id = ++serial;
      timers.set(id, setTimeout(callback, ms));
      return id;
    },
    clearTimeout(id: number) {
      clearTimeout(timers.get(id));
      timers.delete(id);
    },
  };
  const pending = runInNewContext(createPerfProbeSmokeSource(ENDPOINT), sandbox);
  // Both happen synchronously before the first await: no application follow/data feed can run.
  assert.equal(nativeConstructions, 1);
  assert.equal(nativeCloses, 1);
  assert.equal(await pending, true);
  assert.equal("__daPerfDrain" in sandbox, false);
  assert.equal(timers.size, 0);
  assert.equal(frames.size, 0);
  await assert.rejects(
    runInNewContext(createPerfProbeSmokeSource(ENDPOINT), {
      ...sandbox,
      MutationObserver: undefined,
    }),
    /capability is absent/,
  );
});
