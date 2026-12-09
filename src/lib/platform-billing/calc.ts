import type {
  AdjustmentInput,
  CorrectionPlan,
  FeaturePrice,
  InvoiceCalc,
  InvoiceCalcInput,
  InvoiceKind,
  InvoiceLine,
  InvoiceStatus,
  PaymentStatus,
} from "./types";

/**
 * Platform invoice arithmetic — pure, no database.
 *
 * The preview endpoint, draft save and issue step all call this one module, so a
 * teacher-facing figure cannot disagree with the figure that gets frozen onto an
 * issued invoice. It knows nothing about school fees.
 */

export const PLATFORM_ACCESS_KEY = "platform_access";

/** numeric(14,2) holds bigger values, but this catches runaway input early. */
const MAX_TOTAL = 999_999_999_999.99;

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function featureLine(price: FeaturePrice, studentCount: number): InvoiceLine {
  const quantity = price.billing_mode === "per_student" ? studentCount : 1;
  const unitAmount = roundMoney(price.amount);
  return {
    type: "feature",
    key: price.feature_key,
    label: price.label,
    mode: price.billing_mode,
    unitAmount,
    quantity,
    amount: roundMoney(quantity * unitAmount),
    reason: null,
  };
}

function adjustmentLine(adjustment: AdjustmentInput): InvoiceLine {
  const reason = adjustment.reason?.trim() ?? "";
  if (!reason) throw new Error("an adjustment must carry a reason");
  const amount = roundMoney(adjustment.amount);
  return {
    type: "adjustment",
    key: null,
    label: adjustment.label?.trim() || "Adjustment",
    mode: null,
    unitAmount: amount,
    quantity: 1,
    amount,
    reason,
  };
}

/**
 * The full calculation for one normal invoice.
 *
 * Base access is always included. A feature is included only when it is enabled
 * for the school AND present in the active price catalogue AND priced above or
 * equal to zero; a zero-priced feature contributes a zero line, as the review
 * example showed. Adjustments are signed, and the final total cannot be negative.
 */
export function calculateInvoice(input: InvoiceCalcInput): InvoiceCalc {
  if (!Number.isInteger(input.studentCount) || input.studentCount < 0) {
    throw new Error("student count must be a whole number and cannot be negative");
  }

  const enabled = new Set(input.enabledFeatureKeys);
  const lines: InvoiceLine[] = [featureLine(input.base, input.studentCount)];

  for (const price of input.prices) {
    if (price.feature_key === PLATFORM_ACCESS_KEY) continue;
    if (!price.is_active) continue;
    if (!enabled.has(price.feature_key)) continue;
    lines.push(featureLine(price, input.studentCount));
  }

  for (const adjustment of input.adjustments ?? []) {
    const line = adjustmentLine(adjustment);
    if (line.amount !== 0) lines.push(line);
  }

  const subtotal = roundMoney(
    lines.filter((line) => line.type === "feature").reduce((sum, line) => sum + line.amount, 0),
  );
  const adjustmentsTotal = roundMoney(
    lines.filter((line) => line.type === "adjustment").reduce((sum, line) => sum + line.amount, 0),
  );
  const total = roundMoney(subtotal + adjustmentsTotal);

  if (total < 0) {
    throw new Error("an invoice total cannot be negative; issue a credit note instead");
  }
  if (total > MAX_TOTAL) {
    throw new Error("invoice total is too large");
  }

  return {
    currency: input.currency,
    studentCount: input.studentCount,
    lines,
    subtotal,
    adjustmentsTotal,
    total,
  };
}

/** The difference between an issued invoice and what it would be if recalculated. */
export function calculateDelta(currentTotal: number, recalculatedTotal: number): number {
  return roundMoney(recalculatedTotal - currentTotal);
}

/**
 * How to correct an issued invoice. Issued terms are never rewritten:
 *   - nothing changed            -> do nothing
 *   - no payments recorded yet   -> void and reissue (the safe replacement)
 *   - payments already recorded  -> a separate adjustment or credit note
 */
export function planIssuedCorrection(args: {
  currentTotal: number;
  recalculatedTotal: number;
  activePaymentCount: number;
}): CorrectionPlan {
  const delta = calculateDelta(args.currentTotal, args.recalculatedTotal);
  if (delta === 0) return { action: "none" };
  if (args.activePaymentCount === 0) return { action: "reissue" };
  return {
    action: "adjustment",
    kind: delta > 0 ? "adjustment" : "credit_note",
    amount: delta,
  };
}

/**
 * A credit note is stored with a negative total, so a document's contribution
 * to the account balance is simply its total. This guards against a positive
 * value ever being stored on a credit note by mistake.
 */
export function signedDocumentTotal(document: { kind: InvoiceKind; total: number }): number {
  if (document.kind === "credit_note") return -Math.abs(roundMoney(document.total));
  return roundMoney(document.total);
}

/** What is still owed on one invoice. Negative means the invoice was overpaid. */
export function outstandingBalance(total: number, activePaid: number): number {
  return roundMoney(total - activePaid);
}

export function paymentStatusFor(total: number, activePaid: number): PaymentStatus {
  const paid = roundMoney(activePaid);
  const due = roundMoney(total);
  if (paid <= 0) return "unpaid";
  if (paid < due) return "partially_paid";
  if (paid === due) return "paid";
  return "overpaid";
}

/**
 * The whole balance for a school: every invoice and adjustment, minus every
 * credit note, minus active payments. Void documents are excluded.
 */
export function accountBalance(
  documents: Array<{ kind: InvoiceKind; status: InvoiceStatus; total: number }>,
  activePayments: number,
): number {
  const owed = documents
    .filter((document) => document.status !== "void")
    .reduce((sum, document) => sum + signedDocumentTotal(document), 0);
  return roundMoney(owed - roundMoney(activePayments));
}
