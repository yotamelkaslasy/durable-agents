import { describe, expect, it } from "vite-plus/test";

import { formatDuration } from "./duration.ts";

describe("formatDuration", () => {
  it("formats on upstream's two-unit ladder and never a negative clock", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(999)).toBe("0s");
    expect(formatDuration(65_000)).toBe("1m 5s");
    expect(formatDuration(3_600_000)).toBe("1h 0m");
    expect(formatDuration(90_000_000)).toBe("25h 0m");
    expect(formatDuration(-5_000)).toBe("0s");
  });
});
