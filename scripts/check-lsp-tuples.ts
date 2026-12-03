/**
 * check-lsp-tuples.ts
 *
 * Gate over the two copies of the LSP operation vocabulary: the host seam's
 * `POSITION_OPERATIONS` + `POSITIONLESS_OPERATIONS` and the client row's local
 * `LSP_OPERATIONS` + `LSP_POSITIONLESS_OPERATIONS`. A client package may not import the
 * host package, so a co-located test cannot see the host copy; this root script can see both
 * and runs in `pnpm verify`.
 *
 * Usage: vpx scripts/check-lsp-tuples.ts
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  POSITIONLESS_OPERATIONS as HOST_POSITIONLESS_OPERATIONS,
  POSITION_OPERATIONS as HOST_POSITION_OPERATIONS,
} from "../packages/host-lsp/src/types.ts";
import {
  LSP_OPERATIONS as CLIENT_LSP_OPERATIONS,
  LSP_POSITIONLESS_OPERATIONS as CLIENT_POSITIONLESS_OPERATIONS,
} from "../packages/client-tools/src/lsp-row.ts";

/** The five tuples this check compares. */
export interface LspTupleInput {
  readonly hostOperations: readonly string[];
  readonly hostPositionOperations: readonly string[];
  readonly hostPositionlessOperations: readonly string[];
  readonly clientOperations: readonly string[];
  readonly clientPositionlessOperations: readonly string[];
}

/** One tuple that disagrees with the value it must equal. */
export interface LspTupleViolation {
  /** Which tuple is wrong. */
  readonly tuple: string;
  /** The value it must equal. */
  readonly expected: readonly string[];
  /** The value found. */
  readonly actual: readonly string[];
}

/** Whether two tuples hold the same strings in the same order. */
function same(actual: readonly string[], expected: readonly string[]): boolean {
  return (
    actual.length === expected.length && actual.every((value, index) => value === expected[index])
  );
}

/**
 * Compare the host and client vocabularies.
 * @param input - the five tuples, already resolved.
 * @returns every disagreement, naming the tuple and both values.
 */
export function compareLspTuples(input: LspTupleInput): LspTupleViolation[] {
  const violations: LspTupleViolation[] = [];
  const expectedOperations = [...input.hostPositionOperations, ...input.hostPositionlessOperations];
  if (!same(input.hostOperations, expectedOperations)) {
    violations.push({
      tuple: "host LSP_OPERATIONS",
      expected: expectedOperations,
      actual: input.hostOperations,
    });
  }
  if (!same(input.clientOperations, expectedOperations)) {
    violations.push({
      tuple: "client LSP_OPERATIONS",
      expected: expectedOperations,
      actual: input.clientOperations,
    });
  }
  if (!same(input.clientPositionlessOperations, input.hostPositionlessOperations)) {
    violations.push({
      tuple: "client positionless tuple",
      expected: input.hostPositionlessOperations,
      actual: input.clientPositionlessOperations,
    });
  }
  return violations;
}

/** Compare the committed tuples in this tree. */
export function findLspTupleViolations(): LspTupleViolation[] {
  return compareLspTuples({
    hostOperations: [...HOST_POSITION_OPERATIONS, ...HOST_POSITIONLESS_OPERATIONS],
    hostPositionOperations: HOST_POSITION_OPERATIONS,
    hostPositionlessOperations: HOST_POSITIONLESS_OPERATIONS,
    clientOperations: CLIENT_LSP_OPERATIONS,
    clientPositionlessOperations: CLIENT_POSITIONLESS_OPERATIONS,
  });
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const violations = findLspTupleViolations();
  if (violations.length === 0) {
    console.log(
      `check-lsp-tuples: host and client LSP operation tuples agree (${String(
        CLIENT_LSP_OPERATIONS.length,
      )} operations).`,
    );
    process.exitCode = 0;
  } else {
    for (const violation of violations) {
      console.error(
        `  ${violation.tuple}: expected [${violation.expected.join(", ")}], found [${violation.actual.join(", ")}]`,
      );
    }
    console.error(`check-lsp-tuples: ${String(violations.length)} LSP tuple(s) disagree.`);
    process.exitCode = 1;
  }
}
