import { describe, expect, it } from "vitest";
import {
  accountBalance,
  calculateInvoice,
  calculateDelta,
  outstandingBalance,
  paymentStatusFor,
  planIssuedCorrection,
  roundMoney,
  signedDocumentTotal,
  PLATFORM_ACCESS_KEY,
} from "../calc";
import type { FeaturePrice, InvoiceCalcInput } from "../types";

const base: FeaturePrice = {
  feature_key: PLATFORM_ACCESS_KEY,
  label: "Platform access",
  billing_mode: "per_student",
  amount: 500,
  is_active: true,
};

const price = (over: Partial<FeaturePrice> = {}): FeaturePrice => ({
  feature_key: "cbt",
  label: "CBT",
  billing_mode: "per_student",
  amount: 100,
  is_active: true,
  ...over,
});

const input = (over: Partial<InvoiceCalcInput> = {}): InvoiceCalcInput => ({
  currency: "NGN",
  studentCount: 150,
  base,
  prices: [
    price({ feature_key: "cbt", label: "CBT", amount: 100 }),
    price({ feature_key: "website", label: "Website", amount: 0 }),
    price({ feature_key: "finance", label: "Finance module", amount: 50 }),
  ],
  enabledFeatureKeys: ["cbt", "website", "finance"],
  ...over,
});

describe("calculateInvoice", () => {
  it("matches the reviewed example: ₦500 + ₦100 + ₦0 + ₦50 × 150", () => {
    const calc = calculateInvoice(input());
    expect(calc.subtotal).toBe(97_500);
    expect(calc.adjustmentsTotal).toBe(0);
    expect(calc.total).toBe(97_500);
    expect(calc.lines.map((line) => line.label)).toEqual([
      "Platform access",
      "CBT",
      "Website",
      "Finance module",
    ]);
  });

  it("never bills a feature the school has not enabled", () => {
    const calc = calculateInvoice(input({ enabledFeatureKeys: ["cbt"] }));
    expect(calc.lines.map((line) => line.key)).toEqual([PLATFORM_ACCESS_KEY, "cbt"]);
    expect(calc.total).toBe(90_000);
  });

  it("never bills a feature missing from the active catalogue", () => {
    const calc = calculateInvoice(
      input({
        prices: [price({ feature_key: "cbt", amount: 100 })],
        enabledFeatureKeys: ["cbt", "attendance"],
      }),
    );
    expect(calc.lines.map((line) => line.key)).toEqual([PLATFORM_ACCESS_KEY, "cbt"]);
  });

  it("keeps a zero-priced feature as a zero line", () => {
    const calc = calculateInvoice(input({ enabledFeatureKeys: ["website"] }));
    const website = calc.lines.find((line) => line.key === "website");
    expect(website?.amount).toBe(0);
    expect(calc.total).toBe(75_000);
  });

  it("charges a fixed feature once, not per student", () => {
    const calc = calculateInvoice(
      input({
        prices: [price({ feature_key: "setup", label: "Setup", billing_mode: "fixed", amount: 20_000 })],
        enabledFeatureKeys: ["setup"],
      }),
    );
    const setup = calc.lines.find((line) => line.key === "setup");
    expect(setup).toMatchObject({ quantity: 1, amount: 20_000 });
    expect(calc.total).toBe(95_000);
  });

  it("applies a signed discount and a surcharge", () => {
    const calc = calculateInvoice(
      input({
        adjustments: [
          { label: "Early payment discount", amount: -2_500, reason: "Approved discount" },
          { label: "Setup fee", amount: 5_000, reason: "One-off setup" },
        ],
      }),
    );
    expect(calc.adjustmentsTotal).toBe(2_500);
    expect(calc.total).toBe(100_000);
  });

  it("refuses a discount that would make the invoice negative", () => {
    expect(() =>
      calculateInvoice(
        input({ adjustments: [{ label: "Too much", amount: -200_000, reason: "Mistake" }] }),
      ),
    ).toThrow(/cannot be negative/);
  });

  it("refuses an adjustment with no reason", () => {
    expect(() =>
      calculateInvoice(input({ adjustments: [{ label: "Discount", amount: -500, reason: " " }] })),
    ).toThrow(/reason/);
  });

  it("refuses a fractional or negative student count", () => {
    expect(() => calculateInvoice(input({ studentCount: 10.5 }))).toThrow(/whole number/);
    expect(() => calculateInvoice(input({ studentCount: -1 }))).toThrow(/whole number/);
  });
});

describe("planIssuedCorrection", () => {
  it("does nothing when the recalculated total is unchanged", () => {
    expect(
      planIssuedCorrection({ currentTotal: 97_500, recalculatedTotal: 97_500, activePaymentCount: 1 }),
    ).toEqual({ action: "none" });
  });

  it("voids and reissues when no payment has been recorded", () => {
    expect(
      planIssuedCorrection({ currentTotal: 97_500, recalculatedTotal: 100_000, activePaymentCount: 0 }),
    ).toEqual({ action: "reissue" });
  });

  it("creates an adjustment invoice when the total rose and payments exist", () => {
    expect(
      planIssuedCorrection({ currentTotal: 97_500, recalculatedTotal: 100_000, activePaymentCount: 2 }),
    ).toEqual({ action: "adjustment", kind: "adjustment", amount: 2_500 });
  });

  it("creates a credit note when the total fell and payments exist", () => {
    expect(
      planIssuedCorrection({ currentTotal: 97_500, recalculatedTotal: 90_000, activePaymentCount: 1 }),
    ).toEqual({ action: "adjustment", kind: "credit_note", amount: -7_500 });
  });
});

describe("balances", () => {
  it("calculates the outstanding balance", () => {
    expect(outstandingBalance(97_500, 50_000)).toBe(47_500);
    expect(outstandingBalance(97_500, 0)).toBe(97_500);
    expect(outstandingBalance(97_500, 100_000)).toBe(-2_500);
  });

  it("derives the payment status", () => {
    expect(paymentStatusFor(97_500, 0)).toBe("unpaid");
    expect(paymentStatusFor(97_500, 50_000)).toBe("partially_paid");
    expect(paymentStatusFor(97_500, 97_500)).toBe("paid");
    expect(paymentStatusFor(97_500, 100_000)).toBe("overpaid");
  });

  it("treats a credit note as a negative document", () => {
    expect(signedDocumentTotal({ kind: "credit_note", total: 7_500 })).toBe(-7_500);
    expect(signedDocumentTotal({ kind: "invoice", total: 97_500 })).toBe(97_500);
  });

  it("nets invoices, credit notes and payments, ignoring void documents", () => {
    const balance = accountBalance(
      [
        { kind: "invoice", status: "issued", total: 97_500 },
        { kind: "credit_note", status: "issued", total: 7_500 },
        { kind: "invoice", status: "void", total: 50_000 },
      ],
      40_000,
    );
    expect(balance).toBe(50_000);
  });
});

describe("roundMoney", () => {
  it("rounds to two decimal places", () => {
    expect(roundMoney(10.005)).toBe(10.01);
    expect(roundMoney(10.004)).toBe(10);
    expect(roundMoney(Number.NaN)).toBe(0);
  });

  it("calculateDelta is the difference", () => {
    expect(calculateDelta(97_500, 90_000)).toBe(-7_500);
  });
});
