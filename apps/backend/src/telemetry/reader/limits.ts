/** Every bounded query rejects a non-positive or non-integer limit with the same error. */
export function assertLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit <= 0) {
    throw new RangeError(`limit must be a positive integer (got ${limit})`);
  }
}
