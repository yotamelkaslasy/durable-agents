/**
 * The order Chord's SQLite telemetry store reads spans in: start time, then recorder order.
 * A span id is `<scope>:<counter>`, so `length(id)` before `id` compares the counter as a
 * number (`scope:9` before `scope:10`); plain text order would put `scope:10` first and a
 * same-microsecond root span could lose its place. `desc` reverses the start time only and
 * keeps the recorder tie-break, so a newest-first page still reads one microsecond in start
 * order.
 */
export function spanOrder(direction: "asc" | "desc", qualifier = ""): string {
  const startedUs = `${qualifier}started_us`;
  const id = `${qualifier}id`;
  const start = direction === "asc" ? startedUs : `${startedUs} DESC`;
  return `${start}, length(${id}), ${id}`;
}
