/**
 * Platform billing — shared types (Super Admin only).
 *
 * This domain is deliberately separate from school finance. A platform invoice
 * is money a SCHOOL pays SchoolAid; `student_bills`, `payments` and `receipts`
 * are money a PARENT pays a school and are never read or written here.
 */

export type PlatformCurrency = "NGN" | "XOF";

export type BillingMode = "per_student" | "fixed";

/** A normal invoice, a credit note (negative) or an adjustment (either sign). */
export type InvoiceKind = "invoice" | "credit_note" | "adjustment";

export type InvoiceStatus = "draft" | "issued" | "void";

export type PaymentStatus = "unpaid" | "partially_paid" | "paid" | "overpaid";

export type PaymentSource = "manual" | "historical" | "system";

export type FeaturePrice = {
  feature_key: string;
  label: string;
  billing_mode: BillingMode;
  amount: number;
  is_active: boolean;
};

export type AdjustmentInput = {
  label: string;
  /** Signed: positive is a surcharge, negative is a discount. */
  amount: number;
  reason: string;
};

export type InvoiceCalcInput = {
  currency: PlatformCurrency;
  studentCount: number;
  /** The base "platform access" price row. */
  base: FeaturePrice;
  /** The full price catalogue. Only active, enabled module keys are billed. */
  prices: FeaturePrice[];
  /** Keys from `school_features` where is_enabled = true. */
  enabledFeatureKeys: string[];
  adjustments?: AdjustmentInput[];
};

export type InvoiceLine = {
  type: "feature" | "adjustment";
  key: string | null;
  label: string;
  mode: BillingMode | null;
  unitAmount: number;
  quantity: number;
  amount: number;
  reason?: string | null;
};

export type InvoiceCalc = {
  currency: PlatformCurrency;
  studentCount: number;
  lines: InvoiceLine[];
  subtotal: number;
  adjustmentsTotal: number;
  total: number;
};

export type CorrectionPlan =
  | { action: "none" }
  | { action: "reissue" }
  | { action: "adjustment"; kind: "adjustment" | "credit_note"; amount: number };
