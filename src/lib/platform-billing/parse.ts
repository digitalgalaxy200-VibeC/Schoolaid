import { ValidationErrors, bool, number, objectList, oneOf, text, uuid } from "@/lib/validate";
import type { AdjustmentInput, PaymentSource, PlatformCurrency } from "./types";

/**
 * Request parsing shared by the billing routes. The validators accumulate every
 * problem at once, so a caller learns all bad fields in one response.
 */

export type ParsedInvoiceInput = {
  schoolId: string;
  sessionId: string | null;
  termId: string | null;
  periodLabel: string | null;
  currency: PlatformCurrency | null;
  studentCount: number | null;
  studentCountManual: boolean;
  studentCountReason: string | null;
  notes: string | null;
  dueAt: string | null;
  adjustments: AdjustmentInput[];
};

export function parseInvoiceInput(body: unknown, errors: ValidationErrors): ParsedInvoiceInput {
  const schoolId = uuid(body, "school_id", errors, { required: true }) ?? "";
  const sessionId = uuid(body, "session_id", errors);
  const termId = uuid(body, "term_id", errors);
  const periodLabel = text(body, "period_label", errors, { max: 200 });
  const currency = oneOf(body, "currency", ["NGN", "XOF"] as const, errors);
  const studentCount = number(body, "student_count", errors, { integer: true, min: 0, max: 100000 });
  const studentCountManual = bool(body, "student_count_manual", errors) ?? false;
  const studentCountReason = text(body, "student_count_reason", errors, { max: 500 });
  const notes = text(body, "notes", errors, { max: 2000 });
  const dueAt = text(body, "due_at", errors, { max: 40 });

  if (studentCountManual && !studentCountReason) {
    errors.add("student_count_reason", "is required when the student count is adjusted");
  }

  return {
    schoolId,
    sessionId,
    termId,
    periodLabel,
    currency: currency as PlatformCurrency | null,
    studentCount,
    studentCountManual,
    studentCountReason,
    notes,
    dueAt,
    adjustments: parseAdjustments(body, errors),
  };
}

export function parseAdjustments(body: unknown, errors: ValidationErrors): AdjustmentInput[] {
  const rows = objectList(body, "adjustments", errors, { max: 20 }) ?? [];
  const out: AdjustmentInput[] = [];

  rows.forEach((row, index) => {
    const child = errors.child(`adjustments[${index}]`);
    const label = text(row, "label", child, { required: true, max: 120 });
    const amount = number(row, "amount", child, { required: true });
    const reason = text(row, "reason", child, { required: true, max: 500 });
    if (amount !== null && amount === 0) child.add("amount", "cannot be zero");
    if (label && amount !== null && reason) {
      out.push({ label, amount, reason });
    }
  });

  return out;
}

export type ParsedPayment = {
  amount: number;
  paidAt: string | null;
  method: string;
  reference: string | null;
  evidenceUrl: string | null;
  notes: string | null;
  paymentSource: PaymentSource;
  idempotencyKey: string | null;
};

export function parsePayment(body: unknown, errors: ValidationErrors): ParsedPayment {
  const amount = number(body, "amount", errors, { required: true, min: 0.01 });
  const paidAt = text(body, "paid_at", errors, { max: 40 });
  const method = text(body, "method", errors, { required: true, max: 60 });
  const reference = text(body, "reference", errors, { max: 200 });
  const evidenceUrl = text(body, "evidence_url", errors, { max: 500 });
  const notes = text(body, "notes", errors, { max: 1000 });
  const paymentSource = oneOf(
    body,
    "payment_source",
    ["manual", "historical", "system"] as const,
    errors,
  );
  const idempotencyKey = text(body, "idempotency_key", errors, { max: 120 });

  if (paidAt && Number.isNaN(new Date(paidAt).getTime())) {
    errors.add("paid_at", "must be a valid date");
  }

  return {
    amount: amount ?? 0,
    paidAt,
    method: method ?? "other",
    reference,
    evidenceUrl,
    notes,
    paymentSource: (paymentSource as PaymentSource | null) ?? "manual",
    idempotencyKey,
  };
}
