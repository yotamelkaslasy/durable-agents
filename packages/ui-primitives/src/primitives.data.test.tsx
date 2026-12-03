import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { InputGroup } from "./input-group.tsx";

const here = dirname(fileURLToPath(import.meta.url));
const falseAttribute = /data-[a-z0-9-]+=\{false\}/;
const falseBranch = /data-[a-z0-9-]+=\{[^}\n]*\?\s*[^}\n]*:\s*false\s*\}/;

describe("data attributes", () => {
  it("never publishes the string false from a component", () => {
    const files = readdirSync(here).filter(
      (name) => name.endsWith(".tsx") && !name.includes(".test."),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const source = readFileSync(join(here, name), "utf8");
      expect(source, name).not.toMatch(falseAttribute);
      expect(source, name).not.toMatch(falseBranch);
    }
  });

  it("omits data-dim while dim and uses none rather than false", () => {
    const { rerender } = render(
      <InputGroup>
        <input aria-label="Field" />
      </InputGroup>,
    );
    expect(screen.getByRole("group").hasAttribute("data-dim")).toBe(false);

    rerender(
      <InputGroup dim={false}>
        <input aria-label="Field" />
      </InputGroup>,
    );
    expect(screen.getByRole("group").getAttribute("data-dim")).toBe("none");
  });
});
