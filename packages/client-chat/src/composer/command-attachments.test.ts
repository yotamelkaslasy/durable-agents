import { describe, expect, it } from "vite-plus/test";

import { attachmentsUnsupportedNotice, commandRefusingAttachments } from "./command-attachments.ts";

describe("commandRefusingAttachments", () => {
  it("names both current commands and ignores a longer word or a message", () => {
    expect(commandRefusingAttachments("/compact")).toBe("compact");
    expect(commandRefusingAttachments("  /compact now  ")).toBe("compact");
    expect(commandRefusingAttachments("/plan")).toBe("plan");
    expect(commandRefusingAttachments("/plan off")).toBe("plan");
    expect(commandRefusingAttachments("/plans")).toBeUndefined();
    expect(commandRefusingAttachments("see this")).toBeUndefined();
    expect(commandRefusingAttachments("")).toBeUndefined();
  });
});

describe("attachmentsUnsupportedNotice", () => {
  it("is upstream's sentence for both commands", () => {
    expect(attachmentsUnsupportedNotice("compact")).toBe(
      "/compact does not accept attachments; remove them first",
    );
    expect(attachmentsUnsupportedNotice("plan")).toBe(
      "/plan does not accept attachments; remove them first",
    );
  });
});
