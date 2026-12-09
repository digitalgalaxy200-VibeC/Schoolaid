import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, number, oneOf, text, uuid } from "@/lib/validate";
import {
  isPlatformBillingUnavailable,
  loadInvoice,
  loadInvoiceBundle,
} from "@/lib/platform-billing/server";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) {
    return NextResponse.json({ error: "A valid invoice id is required" }, { status: 400 });
  }

  const body = await request.json().catch(() => ({}));
  const kind = oneOf(body, "kind", ["adjustment", "credit_note"] as const, errors, {
    required: true,
  });
  const label = text(body, "label", errors, { required: true, max: 120 });
  const amount = number(body, "amount", errors, { required: true });
  const reason = text(body, "reason", errors, { required: true, min: 5, max: 500 });
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  if (kind === "adjustment" && (amount ?? 0) <= 0) {
    return NextResponse.json(
      { error: "an adjustment invoice must have a positive amount" },
      { status: 400 },
    );
  }
  if (kind === "credit_note" && (amount ?? 0) >= 0) {
    return NextResponse.json(
      { error: "a credit note must have a negative amount" },
      { status: 400 },
    );
  }

  const supabase = getServiceClient();
  const invoice = await loadInvoice(supabase, id);
  if (!invoice) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  if (invoice.status !== "issued") {
    return NextResponse.json(
      { error: "Adjustments are only created against an issued invoice" },
      { status: 409 },
    );
  }

  const payload = {
    school_id: invoice.school_id,
    kind,
    parent_invoice_id: id,
    session_id: invoice.session_id,
    term_id: invoice.term_id,
    period_label: invoice.period_label,
    currency: invoice.currency,
    student_count: 0,
    student_count_manual: false,
    student_count_reason: null,
    notes: `Correction for ${invoice.invoice_number ?? invoice.id}`,
    due_at: null,
    lines: [
      {
        line_type: "adjustment",
        feature_key: null,
        label,
        billing_mode: null,
        unit_amount: amount,
        quantity: 1,
        amount,
        reason,
      },
    ],
  };

  const { data, error } = await supabase.rpc("platform_create_adjustment", {
    p_parent_id: id,
    p_kind: kind,
    p_payload: payload,
    p_actor: userId,
  });

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json(
        {
          error:
            "Platform billing is not enabled on this database yet: migration 088 has not been applied.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: error.message }, { status: 409 });
  }

  const newId = Array.isArray(data) ? data[0] : data;
  if (!newId) {
    return NextResponse.json({ error: "The correction could not be created" }, { status: 500 });
  }

  const bundle = await loadInvoiceBundle(supabase, newId as string);
  return NextResponse.json(bundle, { status: 201 });
}
