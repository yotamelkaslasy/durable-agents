import { describe, expect, it } from "vite-plus/test";

import { sessionHeading } from "./session-label.ts";

describe("sessionHeading", () => {
  it("reads New session until a host title exists, never the id", () => {
    expect(sessionHeading("4", undefined)).toBe("New session");
    expect(sessionHeading("4", "  ")).toBe("New session");
    expect(sessionHeading("4", "Ship the ring")).toBe("Ship the ring");
    expect(sessionHeading(undefined, undefined)).toBe("New session");
  });
});
