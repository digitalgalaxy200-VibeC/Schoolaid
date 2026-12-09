import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, number, uuid } from "@/lib/validate";
import { buildInvoice, loadInvoice } from "@/lib/platform-billing/server";
import { parseAdjustments } from "@/lib/platform-billing/parse";
import { planIssuedCorrection } from "@/lib/platform-billing/calc";
import type { AdjustmentInput } from "@/lib/platform-billing/types";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) {
    return NextResponse.json({ error: "A valid invoice id is required" }, { status: 400 });
  }

  const supabase = getServiceClient();
  const invoice = await loadInvoice(supabase, id);
  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  if (invoice.status !== "issued") {
    return NextResponse.json(
      { error: "Only an issued invoice can be recalculated" },
      { status: 409 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const studentCount =
    number(body, "student_count", errors, { integer: true, min: 0, max: 100000 }) ??
    invoice.student_count;
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  // If the caller supplies adjustments, use them. Otherwise keep the ones that
  // were frozen onto the issued invoice, so the delta isolates price/feature
  // changes rather than silently deleting a discount.
  let adjustments: AdjustmentInput[];
  if (Object.prototype.hasOwnProperty.call(body, "adjustments")) {
    adjustments = parseAdjustments(body, errors);
    if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });
  } else {
    const { data: lines } = await supabase
      .from("platform_invoice_lines")
      .select("label, amount, reason")
      .eq("invoice_id", id)
      .eq("line_type", "adjustment")
      .order("display_order");
    adjustments = ((lines ?? []) as Array<{ label: string; amount: number; reason: string | null }>).map(
      (line) => ({
        label: line.label,
        amount: Number(line.amount),
        reason: line.reason ?? "Adjustment on the issued invoice",
      }),
    );
  }

  let built;
  try {
    built = await buildInvoice(supabase, {
      schoolId: invoice.school_id,
      sessionId: invoice.session_id,
      termId: invoice.term_id,
      periodLabel: invoice.period_label,
      currency: invoice.currency,
      studentCount,
      studentCountManual: invoice.student_count_manual,
      studentCountReason: invoice.student_count_reason,
      adjustments,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not recalculate the invoice" },
      { status: 400 },
    );
  }

  const { count } = await supabase
    .from("platform_invoice_payments")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", id)
    .is("voided_at", null);

  const currentTotal = Number(invoice.total);
  const recalculatedTotal = built.calc.total;
  const delta = Math.round((recalculatedTotal - currentTotal) * 100) / 100;

  return NextResponse.json({
    invoice,
    current_total: currentTotal,
    recalculated_total: recalculatedTotal,
    delta,
    active_payment_count: count ?? 0,
    plan: planIssuedCorrection({
      currentTotal,
      recalculatedTotal,
      activePaymentCount: count ?? 0,
    }),
    calc: built.calc,
  });
}
