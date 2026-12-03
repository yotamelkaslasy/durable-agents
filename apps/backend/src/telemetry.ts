import {
  type TelemetryContext,
  type TelemetryMetrics,
  type TelemetryPropagation,
  type TelemetrySpan,
  type TelemetryStore,
  type SpanOptions,
  type SpanStatus,
  type SpanLink,
  NOOP_TELEMETRY_CONTEXT,
  NOOP_TELEMETRY_METRICS,
} from "@earendil-works/pi-telemetry";
import { createSqliteTelemetry } from "@earendil-works/chord/telemetry-sqlite";
import { openNodeSqliteDatabase } from "@earendil-works/chord/sqlite/node";
import { telemetryDatabasePath } from "./telemetry/database.js";
import type { TelemetrySettings } from "./telemetry-settings.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The backend-owned recorder and the context handed to `Harness.open`. Disabled
 * telemetry is the no-op context with a matching lifecycle, so the host never branches.
 */
export interface BackendTelemetry {
  readonly context: TelemetryContext;
  /** Settled spans and metrics, for local inspection; the browser never sees them. */
  readonly store?: TelemetryStore;
  /** Persist settled spans and completed metric intervals; `close` drains too. */
  flush(): Promise<void>;
  /** Flush, stop recording, and close the database. Idempotent. */
  close(): Promise<void>;
}

/**
 * Hide the pi-ai span and metric families while keeping Durable recording,
 * propagation and metrics. Enabled returns the recorder unchanged.
 */
export function filterAiTelemetry(context: TelemetryContext, enabled: boolean): TelemetryContext {
  if (enabled) return context;

  const wrappedContexts = new WeakMap<TelemetryContext, TelemetryContext>();
  const wrappedSpans = new WeakMap<TelemetrySpan, TelemetrySpan>();
  const originalContexts = new WeakMap<TelemetryContext, TelemetryContext>();
  // Adapters and model clients key caches on these objects (pi-ai caches metric
  // instruments per metrics object), so there is one wrapper per underlying object.
  const filteredMetricsCache = new WeakMap<TelemetryMetrics, TelemetryMetrics>();
  const filteredPropagationCache = new WeakMap<TelemetryPropagation, TelemetryPropagation>();

  const originalOf = (value: TelemetryContext): TelemetryContext =>
    originalContexts.get(value) ?? value;

  function filteredMetrics(metrics: TelemetryMetrics): TelemetryMetrics {
    const existing = filteredMetricsCache.get(metrics);
    if (existing !== undefined) return existing;
    const filtered: TelemetryMetrics = {
      counter: (name, options) =>
        name.startsWith("pi.ai.")
          ? NOOP_TELEMETRY_METRICS.counter(name, options)
          : metrics.counter(name, options),
      upDownCounter: (name, options) =>
        name.startsWith("pi.ai.")
          ? NOOP_TELEMETRY_METRICS.upDownCounter(name, options)
          : metrics.upDownCounter(name, options),
      histogram: (name, options) => {
        if (name.startsWith("pi.ai.")) return NOOP_TELEMETRY_METRICS.histogram(name, options);
        const instrument = metrics.histogram(name, options);
        return {
          record: (value, attributes, metricContext) =>
            instrument.record(
              value,
              attributes,
              metricContext === undefined ? undefined : originalOf(metricContext),
            ),
        };
      },
    };
    filteredMetricsCache.set(metrics, filtered);
    return filtered;
  }

  function filteredPropagation(propagation: TelemetryPropagation): TelemetryPropagation {
    const existing = filteredPropagationCache.get(propagation);
    if (existing !== undefined) return existing;
    const filtered: TelemetryPropagation = {
      inject: (parent) => propagation.inject(originalOf(parent)),
      extract: (carrier) => wrapContext(propagation.extract(carrier)),
    };
    filteredPropagationCache.set(propagation, filtered);
    return filtered;
  }

  const suppressedSpan = (parent: TelemetryContext): TelemetrySpan => ({
    ...(parent.metrics === undefined ? {} : { metrics: filteredMetrics(parent.metrics) }),
    ...(parent.propagation === undefined
      ? {}
      : { propagation: filteredPropagation(parent.propagation) }),
    startSpan: (options, callback) => startSpan(parent, options, callback),
    addLink: () => {},
    addEvent: () => {},
    setAttributes: () => {},
    setStatus: () => {},
  });

  const wrapSpan = (span: TelemetrySpan): TelemetrySpan => {
    const existing = wrappedSpans.get(span);
    if (existing !== undefined) return existing;
    const wrappedContext = wrapContext(span);
    const wrapped: TelemetrySpan = {
      ...wrappedContext,
      addLink: (link: SpanLink) => span.addLink({ ...link, context: originalOf(link.context) }),
      addEvent: (name, attributes) => span.addEvent(name, attributes),
      setAttributes: (attributes) => span.setAttributes(attributes),
      setStatus: (status: SpanStatus) => span.setStatus(status),
    };
    wrappedSpans.set(span, wrapped);
    originalContexts.set(wrapped, span);
    return wrapped;
  };

  function wrapContext(parent: TelemetryContext): TelemetryContext {
    const existing = wrappedContexts.get(parent);
    if (existing !== undefined) return existing;
    const wrapped: TelemetryContext = {
      ...(parent.metrics === undefined ? {} : { metrics: filteredMetrics(parent.metrics) }),
      ...(parent.propagation === undefined
        ? {}
        : { propagation: filteredPropagation(parent.propagation) }),
      startSpan: (options, callback) => startSpan(parent, options, callback),
    };
    wrappedContexts.set(parent, wrapped);
    originalContexts.set(wrapped, parent);
    return wrapped;
  }

  function startSpan<T>(
    parent: TelemetryContext,
    options: SpanOptions,
    callback: (span: TelemetrySpan) => T | Promise<T>,
  ): Promise<T> {
    if (options.name.startsWith("pi.ai.")) {
      try {
        return Promise.resolve(callback(suppressedSpan(parent)));
      } catch (error) {
        return Promise.reject(error);
      }
    }
    // Creation-time links carry a context handle; adapters resolve it by identity,
    // so a wrapped target must be unwrapped before it is forwarded.
    const forwarded =
      options.links === undefined
        ? options
        : {
            ...options,
            links: options.links.map((link) => ({ ...link, context: originalOf(link.context) })),
          };
    return parent.startSpan(forwarded, (span) => callback(wrapSpan(span)));
  }

  return wrapContext(context);
}

/** Open `telemetry.sqlite` under the data directory when either schema flag is on. */
export async function openBackendTelemetry(
  dataDir: string,
  settings: TelemetrySettings,
): Promise<BackendTelemetry> {
  if (!settings.durable && !settings.ai) {
    return {
      context: NOOP_TELEMETRY_CONTEXT,
      async flush() {},
      async close() {},
    };
  }

  const database = await openNodeSqliteDatabase(telemetryDatabasePath(dataDir));
  let adapter: Awaited<ReturnType<typeof createSqliteTelemetry>>;
  try {
    // Opening the recorder migrates an older store in place, keeping its rows (a
    // version 1 store: real-millisecond started_ms/ended_ms to integer microseconds).
    adapter = await createSqliteTelemetry(database, { retentionMs: SEVEN_DAYS_MS });
  } catch (error) {
    try {
      await database.close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], "telemetry initialization and cleanup failed");
    }
    throw error;
  }

  const context = filterAiTelemetry(adapter, settings.ai);
  let closed = false;
  return {
    context,
    store: adapter,
    flush: () => adapter.flush(),
    close: async () => {
      if (closed) return;
      closed = true;
      const errors: unknown[] = [];
      try {
        await adapter.flush();
      } catch (error) {
        errors.push(error);
      }
      try {
        await adapter.close();
      } catch (error) {
        errors.push(error);
      }
      try {
        await database.close();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length > 0) {
        throw new AggregateError(errors, "telemetry shutdown failed");
      }
    },
  };
}
