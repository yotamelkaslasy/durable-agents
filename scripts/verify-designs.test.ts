import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  DESIGN_MAX_FILES,
  DESIGN_MAX_LINES,
  RULES_SECTIONS,
  REQUIRED_SECTIONS,
  STATUSES,
  findViolations,
  renderSitemap,
  writeSitemap,
} from "./verify-designs.ts";

const temp = mkdtempSync(join(tmpdir(), "da-verify-designs-"));
after(() => rmSync(temp, { recursive: true, force: true }));

let counter = 0;

/** A fresh fixture root. */
function fixture(): string {
  counter += 1;
  const root = join(temp, "case-" + counter);
  mkdirSync(join(root, "docs", "designs"), { recursive: true });
  return root;
}

/** Write docs/designs/README.md with every rules section. */
function writeRules(
  root: string,
  overrides: Partial<Record<string, string>> = {},
  lines?: number,
): void {
  const body = RULES_SECTIONS.map((section) => {
    const text = overrides[section] ?? "Points at the approved design.";
    return section + "\n\n" + text + "\n";
  }).join("\n");
  const text =
    "# Design rules\n\n" + body + (lines === undefined ? "" : "\n".repeat(Math.max(0, lines)));
  writeFileSync(join(root, "docs", "designs", "README.md"), text);
}

/** A valid design body for a status. */
function body(status: string, extra = ""): string {
  const header = [
    "# Fixture design",
    "",
    "Status: " + status,
    "Date: 2026-01-02",
    "Author: Tester",
  ];
  if (status === "approved" || status === "implemented") {
    header.push("Reviewed: docs/designs/reviews/2026-01-02-fixture/1");
  }
  if (status === "superseded") header.push("Superseded by: Another (2026-01-03-another.md)");
  const sections =
    status === "draft"
      ? []
      : status === "archived"
        ? ["## Summary", "", "One paragraph."]
        : REQUIRED_SECTIONS.map((section) => section + "\n\nText.\n");
  return [...header, "", ...sections, extra].join("\n");
}

/** Write a design file. */
function writeDesign(root: string, name: string, content: string): void {
  writeFileSync(join(root, "docs", "designs", name), content);
}

/** Write the retained review set for a design stem and cycle. */
function writeReview(
  root: string,
  stem: string,
  cycle: number,
  files: string[] = ["intake.md", "consolidated_review_report.md", "resolution.md"],
): void {
  const dir = join(root, "docs", "designs", "reviews", stem, String(cycle));
  mkdirSync(dir, { recursive: true });
  for (const file of files) writeFileSync(join(dir, file), "text\n");
}

/** A root with one approved design, its review set, rules, and a current sitemap. */
function cleanRoot(): string {
  const root = fixture();
  writeDesign(root, "2026-01-02-fixture.md", body("approved"));
  writeReview(root, "2026-01-02-fixture", 1);
  writeRules(root);
  writeSitemap(root);
  return root;
}

function messages(root: string): string[] {
  return findViolations(root).map((violation) => violation.message);
}

describe("verify-designs", () => {
  it("accepts a clean tree", () => {
    const root = cleanRoot();
    assert.deepEqual(messages(root), []);
  });

  it("accepts every status value", () => {
    const root = fixture();
    for (const status of STATUSES) {
      const stem = "2026-01-0" + (STATUSES.indexOf(status) + 1) + "-" + status;
      writeDesign(
        root,
        stem + ".md",
        body(status).replace(
          "Date: 2026-01-02",
          "Date: 2026-01-0" + (STATUSES.indexOf(status) + 1),
        ),
      );
      if (status === "approved" || status === "implemented") {
        writeReview(root, stem, 1);
        writeDesign(
          root,
          stem + ".md",
          readFileSync(join(root, "docs", "designs", stem + ".md"), "utf8").replace(
            "Reviewed: docs/designs/reviews/2026-01-02-fixture/1",
            "Reviewed: docs/designs/reviews/" + stem + "/1",
          ),
        );
      }
      if (status === "superseded")
        writeDesign(
          root,
          "2026-01-03-another.md",
          body("proposed")
            .replace("2026-01-02", "2026-01-03")
            .replace("# Fixture design", "# Another")
            .replace("Status: proposed", "Status: proposed") +
            "\nSupersedes: Fixture (2026-01-0" +
            (STATUSES.indexOf(status) + 1) +
            "-" +
            status +
            ".md)\n",
        );
    }
    writeRules(root);
    writeSitemap(root);
    assert.deepEqual(messages(root), []);
  });

  it("rejects an unknown status and a date mismatch", () => {
    const root = cleanRoot();
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace("Status: approved", "Status: shiny"),
    );
    assert.ok(messages(root).some((m) => m.includes("unknown status")));
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace("Date: 2026-01-02", "Date: 2026-01-03"),
    );
    assert.ok(messages(root).some((m) => m.includes("does not match the filename date")));
  });

  it("rejects an invalid calendar date and a bad filename", () => {
    const root = cleanRoot();
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace("Date: 2026-01-02", "Date: 2026-02-30"),
    );
    assert.ok(messages(root).some((m) => m.includes("valid calendar date")));
    writeDesign(root, "notdated.md", body("approved"));
    assert.ok(messages(root).some((m) => m.includes("yyyy-mm-dd-topic")));
  });

  it("rejects a missing section and an out-of-order section", () => {
    const root = cleanRoot();
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace("## Goals", "## Objectives"),
    );
    assert.ok(messages(root).some((m) => m.includes("missing required sections")));
    const swapped = body("approved")
      .replace("## Goals", "## Swapped")
      .replace("## Overview", "## Goals")
      .replace("## Swapped", "## Overview");
    const root2 = cleanRoot();
    writeDesign(root2, "2026-01-02-fixture.md", swapped);
    assert.ok(messages(root2).some((m) => m.includes("out of order")));
  });

  it("rejects missing H1, unknown keys, and out-of-order keys", () => {
    const root = cleanRoot();
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace("# Fixture design\n\n", ""),
    );
    assert.ok(messages(root).some((m) => m.includes("missing H1")));
    const root2 = cleanRoot();
    writeDesign(
      root2,
      "2026-01-02-fixture.md",
      body("approved").replace("Author: Tester", "Colour: blue"),
    );
    assert.ok(messages(root2).some((m) => m.includes("unknown header key")));
    const root3 = cleanRoot();
    writeDesign(
      root3,
      "2026-01-02-fixture.md",
      body("approved").replace(
        "Status: approved\nDate: 2026-01-02",
        "Date: 2026-01-02\nStatus: approved",
      ),
    );
    assert.ok(messages(root3).some((m) => m.includes("out of order")));
  });

  it("enforces archived boundaries", () => {
    const root = cleanRoot();
    writeDesign(root, "2026-01-02-fixture.md", body("archived"));
    writeSitemap(root);
    assert.deepEqual(messages(root), []);
    writeDesign(root, "2026-01-02-fixture.md", body("archived", "\n" + "x\n".repeat(20)));
    assert.ok(messages(root).some((m) => m.includes("over the 15-line cap")));
    writeDesign(root, "2026-01-02-fixture.md", body("archived").replace("## Summary", "## Notes"));
    assert.ok(messages(root).some((m) => m.includes("without `## Summary`")));
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("archived").replace("One paragraph.", "See [x](../README.md)."),
    );
    assert.ok(messages(root).some((m) => m.includes("Markdown link destination")));
  });

  it("requires the supersession back-reference", () => {
    const root = cleanRoot();
    writeReview(root, "2026-01-02-fixture", 1);
    writeDesign(
      root,
      "2026-01-03-another.md",
      body("proposed").replace("2026-01-02", "2026-01-03").replace("# Fixture design", "# Another"),
    );
    writeDesign(root, "2026-01-02-fixture.md", body("superseded"));
    writeSitemap(root);
    assert.ok(messages(root).some((m) => m.includes("does not name this design")));
    assert.deepEqual(
      messages(root).filter((m) => !m.includes("does not name this design")),
      [],
    );
  });

  it("checks Reviewed: folder, cycle, and retained set", () => {
    const root = cleanRoot();
    writeDesign(
      root,
      "2026-01-02-fixture.md",
      body("approved").replace(
        "Reviewed: docs/designs/reviews/2026-01-02-fixture/1",
        "Reviewed: docs/designs/reviews/2026-01-02-other/1",
      ),
    );
    assert.ok(
      messages(root).some((m) => m.includes("must name `docs/designs/reviews/2026-01-02-fixture/")),
    );
    writeDesign(root, "2026-01-02-fixture.md", body("approved"));
    rmSync(join(root, "docs", "designs", "reviews", "2026-01-02-fixture", "1", "resolution.md"));
    assert.ok(messages(root).some((m) => m.includes("missing resolution.md")));
    writeFileSync(
      join(root, "docs", "designs", "reviews", "2026-01-02-fixture", "1", "resolution.md"),
      "text\n",
    );
    assert.deepEqual(messages(root), []);
  });

  it("allows in-flight cycles and raw reports, and enforces retention after approval", () => {
    // A review in flight (draft/proposed) legitimately has several folders and raw stage reports in
    // the tree: the review-evidence commit carries them.
    const inFlight = fixture();
    writeDesign(inFlight, "2026-01-02-fixture.md", body("proposed"));
    writeReview(inFlight, "2026-01-02-fixture", 1, [
      "intake.md",
      "consolidated_review_report.md",
      "resolution.md",
      "zoom_out_report.md",
    ]);
    writeReview(inFlight, "2026-01-02-fixture", 2, [
      "intake.md",
      "consolidated_review_report.md",
      "resolution.md",
      "zoom_out_report.md",
    ]);
    writeRules(inFlight);
    writeSitemap(inFlight);
    assert.deepEqual(messages(inFlight), []);

    // An approved design is final: only the latest retained set remains, with no raw reports.
    const retained = cleanRoot();
    writeReview(retained, "2026-01-02-fixture", 1, [
      "intake.md",
      "consolidated_review_report.md",
      "resolution.md",
      "goldfish_review_report.md",
    ]);
    assert.ok(
      messages(retained).some(
        (m) => m.includes("keeps raw reports") && m.includes("goldfish_review_report.md"),
      ),
    );
    const approved = cleanRoot();
    writeReview(approved, "2026-01-02-fixture", 2);
    assert.ok(messages(approved).some((m) => m.includes("retains 2 review cycles")));
  });

  it("rejects an over-long rules summary and a missing rules section", () => {
    const root = cleanRoot();
    writeRules(root, {}, 120);
    assert.ok(messages(root).some((m) => m.includes("over the 100-line cap")));
    const root2 = fixture();
    writeDesign(root2, "2026-01-02-fixture.md", body("approved"));
    writeReview(root2, "2026-01-02-fixture", 1);
    const rules = RULES_SECTIONS.slice(0, -1)
      .map((section) => section + "\n\nText.\n")
      .join("\n");
    writeFileSync(join(root2, "docs", "designs", "README.md"), "# Rules\n\n" + rules);
    assert.ok(messages(root2).some((m) => m.includes("missing `## Memory`")));
  });

  it("enforces the file and line budgets", () => {
    const root = cleanRoot();
    writeDesign(root, "2026-01-09-big.md", body("proposed", "\n" + "x\n".repeat(DESIGN_MAX_LINES)));
    assert.ok(messages(root).some((m) => m.includes("-line budget")));
    const root2 = cleanRoot();
    for (let i = 0; i < DESIGN_MAX_FILES; i += 1) {
      writeDesign(root2, "2026-02-01-extra" + i + ".md", body("draft"));
    }
    assert.ok(messages(root2).some((m) => m.includes("-file budget")));
  });

  it("rejects a stale or missing sitemap and writes it on demand", () => {
    const root = cleanRoot();
    writeFileSync(join(root, "docs", "designs", "SITEMAP.md"), "stale\n");
    assert.ok(messages(root).some((m) => m.includes("stale")));
    writeSitemap(root);
    assert.deepEqual(messages(root), []);
    rmSync(join(root, "docs", "designs", "SITEMAP.md"));
    assert.ok(messages(root).some((m) => m.includes("missing")));
  });

  it("orders the sitemap by date descending, then filename, and escapes pipes", () => {
    const root = fixture();
    writeDesign(root, "2026-01-02-a.md", body("proposed").replace("# Fixture design", "# A | B"));
    writeDesign(root, "2026-01-02-b.md", body("proposed").replace("# Fixture design", "# B"));
    writeDesign(
      root,
      "2026-01-03-c.md",
      body("proposed").replace("2026-01-02", "2026-01-03").replace("# Fixture design", "# C"),
    );
    writeRules(root);
    const rows = renderSitemap(root)
      .split("\n")
      .filter((line) => line.startsWith("| 2026-"));
    assert.deepEqual(rows, [
      "| 2026-01-03 | proposed | [C](2026-01-03-c.md) | Tester |",
      "| 2026-01-02 | proposed | [A \\| B](2026-01-02-a.md) | Tester |",
      "| 2026-01-02 | proposed | [B](2026-01-02-b.md) | Tester |",
    ]);
  });

  it("does not walk review folders as designs", () => {
    const root = cleanRoot();
    writeReview(root, "2026-01-02-fixture", 1);
    assert.deepEqual(messages(root), []);
  });
});
