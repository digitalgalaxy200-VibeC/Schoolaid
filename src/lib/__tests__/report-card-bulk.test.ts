import { describe, expect, it } from "vitest";
import { eligibleForBulk, summariseBulkResults } from "@/lib/report-card-bulk";

describe("eligibleForBulk", () => {
  it("approves only a submitted class", () => {
    expect(eligibleForBulk({ status: "pending_approval" }, "approve")).toBe(true);
    expect(eligibleForBulk({ status: "approved" }, "approve")).toBe(false);
    expect(eligibleForBulk({ status: "draft" }, "approve")).toBe(false);
    expect(eligibleForBulk({ status: "published" }, "approve")).toBe(false);
  });

  it("publishes only an approved academic class", () => {
    expect(eligibleForBulk({ status: "approved" }, "publish")).toBe(true);
    expect(eligibleForBulk({ status: "approved", format: "academic" }, "publish")).toBe(true);
    // Early Years cards are issued by approval — there is no second step.
    expect(eligibleForBulk({ status: "approved", format: "developmental" }, "publish")).toBe(false);
    expect(eligibleForBulk({ status: "pending_approval" }, "publish")).toBe(false);
  });

  it("returns a class that is submitted or approved", () => {
    expect(eligibleForBulk({ status: "pending_approval" }, "return")).toBe(true);
    expect(eligibleForBulk({ status: "approved" }, "return")).toBe(true);
    // A published card is closed to the teacher; it must be retracted first.
    expect(eligibleForBulk({ status: "published" }, "return")).toBe(false);
    expect(eligibleForBulk({ status: "returned" }, "return")).toBe(false);
  });
});

describe("summariseBulkResults", () => {
  it("says how many classes a clean run touched", () => {
    expect(
      summariseBulkResults("approve", [
        { className: "Year 1", ok: true },
        { className: "Year 2", ok: true },
      ]),
    ).toBe("2 classes approved.");
  });

  it("uses the singular for one class", () => {
    expect(summariseBulkResults("return", [{ className: "Year 1", ok: true }])).toBe(
      "1 class returned.",
    );
  });

  it("names the classes that were refused, and why", () => {
    expect(
      summariseBulkResults("publish", [
        { className: "Year 1", ok: true },
        { className: "Year 4", ok: false, error: "Only approved classes can be published" },
      ]),
    ).toBe("1 of 2 published. Not done: Year 4 — Only approved classes can be published");
  });

  it("falls back when a class has no name or reason", () => {
    expect(summariseBulkResults("approve", [{ className: null, ok: false }])).toBe(
      "0 of 1 approved. Not done: class — refused",
    );
  });
});
