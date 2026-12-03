/**
 * The transcript's render model: the flattened `TranscriptEntry` list folded into the items,
 * process groups, Turn brackets and command rows the page draws, plus the trajectory view's
 * records and ledger/timeline projections over that same layout.
 *
 * Everything here is a pure derivation from `@durable-agents/contracts` facts. The components
 * that render these models stay in `apps/web`: they compose the app's disclosure store, its
 * copy feedback and the plan card, none of which this package may depend on.
 */
export * from "./activity.js";
export * from "./derived.js";
export * from "./goal-round.js";
export * from "./run-failure.js";
export * from "./layout.js";
export * from "./message-clock.js";
export * from "./rows.js";
export * from "./work-details.js";
export * from "./trajectory-record.js";
export * from "./trajectory-ledger-model.js";
export * from "./trajectory-timeline-model.js";
