import { describe, expect, it } from "vite-plus/test";

import {
  backoffCap,
  backoffDelay,
  createRecoveringLink,
  type ConnectionFailure,
  type RecoverableLink,
} from "./recovery.js";

class FakeLink implements RecoverableLink {
  closed = false;
  private lost: ((error?: unknown) => void) | null = null;
  close(): void {
    this.closed = true;
  }
  onLost(listener: (error?: unknown) => void): () => void {
    this.lost = listener;
    return () => {
      if (this.lost === listener) this.lost = null;
    };
  }
  drop(error?: unknown): void {
    this.lost?.(error);
  }
}

function harness(options: { readonly terminal?: ConnectionFailure } = {}) {
  const pending: { ms: number; run: () => void; cancelled: boolean }[] = [];
  const opened: FakeLink[] = [];
  let rejectNext: Error | undefined;
  const owner = createRecoveringLink({
    open: () => {
      if (rejectNext !== undefined) {
        const error = rejectNext;
        rejectNext = undefined;
        return Promise.reject(error);
      }
      const link = new FakeLink();
      opened.push(link);
      return Promise.resolve(link);
    },
    // One sentinel error is the terminal refusal; every other failure is a carrier loss.
    describeFailure: (error) =>
      options.terminal !== undefined && error instanceof Error && error.message === "refused"
        ? options.terminal
        : undefined,
    random: () => 0,
    schedule: (ms, run) => {
      const item = { ms, run, cancelled: false };
      pending.push(item);
      return () => {
        item.cancelled = true;
      };
    },
  });
  const failNext = (message = "backend is not listening") => {
    rejectNext = new Error(message);
  };
  const flush = () => {
    const item = pending.shift();
    if (item !== undefined && !item.cancelled) item.run();
  };
  return { owner, opened, pending, failNext, flush };
}

describe("connection recovery", () => {
  it("doubles the backoff cap from 500ms and stops at 10s", () => {
    expect(backoffCap(1)).toBe(500);
    expect(backoffCap(2)).toBe(1_000);
    expect(backoffCap(3)).toBe(2_000);
    expect(backoffCap(4)).toBe(4_000);
    expect(backoffCap(5)).toBe(8_000);
    expect(backoffCap(6)).toBe(10_000);
    expect(backoffCap(8)).toBe(10_000);
  });

  it("takes the low half of the cap when random is 0", () => {
    expect(backoffDelay(1, () => 0)).toBe(250);
    expect(backoffDelay(2, () => 0)).toBe(500);
    expect(backoffDelay(1, () => 1)).toBe(500);
  });

  it("opens the first attempt immediately and waits the first tier after a drop", async () => {
    const { owner, opened, pending, flush } = harness();
    owner.start();
    await Promise.resolve();
    expect(owner.phase()).toBe("connected");
    expect(opened).toHaveLength(1);

    opened[0]?.drop();
    expect(owner.phase()).toBe("reconnecting");
    expect(owner.current()).toBeNull();
    expect(pending[0]?.ms).toBe(250);
    flush();
    await Promise.resolve();
    expect(owner.phase()).toBe("connected");
    expect(opened).toHaveLength(2);
    expect(opened[0]?.closed).toBe(true);
  });

  it("suspends retries while offline and restarts at the first tier when online", async () => {
    const { owner, opened, pending, flush } = harness();
    owner.setOnline(false);
    owner.start();
    expect(owner.phase()).toBe("disconnected");
    expect(opened).toHaveLength(0);

    owner.setOnline(true);
    expect(owner.phase()).toBe("reconnecting");
    expect(pending[0]?.ms).toBe(250);
    flush();
    await Promise.resolve();
    expect(owner.phase()).toBe("connected");
  });

  it("drops the live link and opens again without waiting on reconnect", async () => {
    const { owner, opened, pending } = harness();
    owner.start();
    await Promise.resolve();
    owner.reconnect();
    await Promise.resolve();
    expect(opened[0]?.closed).toBe(true);
    expect(owner.current()).toBe(opened[1]);
    expect(pending).toHaveLength(0);
    expect(owner.phase()).toBe("connected");
  });

  it("keeps a carrier loss retryable and reopens on the backoff", async () => {
    const { owner, opened, failNext, flush } = harness();
    failNext();
    owner.start();
    await Promise.resolve();
    expect(owner.phase()).toBe("reconnecting");
    expect(owner.failure()).toBeNull();
    flush();
    await Promise.resolve();
    expect(owner.phase()).toBe("connected");
    expect(opened).toHaveLength(1);
  });

  it("latches a terminal refusal: no retry, no reconnect control, reload only", async () => {
    const terminal: ConnectionFailure = {
      code: "contract_mismatch",
      message: "session v1 is not accepted",
    };
    const { owner, opened, pending, failNext } = harness({ terminal });
    const seen: { phase: string; failure: ConnectionFailure | null }[] = [];
    owner.subscribe((phase, _link, failure) => {
      seen.push({ phase, failure });
    });
    failNext("refused");
    owner.start();
    await Promise.resolve();

    expect(owner.phase()).toBe("failed");
    expect(owner.failure()).toEqual(terminal);
    expect(owner.current()).toBeNull();
    // Nothing is scheduled: a contract refusal is not a carrier loss.
    expect(pending).toHaveLength(0);
    expect(opened).toHaveLength(0);
    expect(seen.at(-1)).toEqual({ phase: "failed", failure: terminal });

    // The shell's reconnect control and the browser's online events cannot clear it.
    owner.reconnect();
    owner.setOnline(false);
    owner.setOnline(true);
    await Promise.resolve();
    expect(owner.phase()).toBe("failed");
    expect(owner.failure()).toEqual(terminal);
    expect(pending).toHaveLength(0);
    expect(opened).toHaveLength(0);
    // The page's only outcome is a reload; closing the owner is still clean.
    owner.close();
    expect(owner.phase()).toBe("failed");
  });

  it("latches a terminal refusal discovered after the initial health grant", async () => {
    const terminal: ConnectionFailure = { code: "forbidden", message: "authorization revoked" };
    const { owner, opened, pending } = harness({ terminal });
    owner.start();
    await Promise.resolve();
    opened[0]?.drop(new Error("refused"));
    expect(owner.phase()).toBe("failed");
    expect(owner.failure()).toEqual(terminal);
    expect(pending).toHaveLength(0);
    owner.close();
  });

  it("retries a failed open and stops when closed", async () => {
    const { owner, opened, pending, failNext, flush } = harness();
    failNext();
    owner.start();
    await Promise.resolve();
    expect(owner.phase()).toBe("reconnecting");
    expect(pending[0]?.ms).toBe(250);
    owner.close();
    flush();
    await Promise.resolve();
    expect(opened).toHaveLength(0);
  });
});
