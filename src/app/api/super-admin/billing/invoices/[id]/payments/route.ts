import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import {
  firstRow,
  isPlatformBillingUnavailable,
  loadInvoiceBundle,
} from "@/lib/platform-billing/server";
import { parsePayment } from "@/lib/platform-billing/parse";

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
  const payment = parsePayment(body, errors);
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { data, error } = await supabase.rpc("platform_record_payment", {
    p_invoice_id: id,
    p_amount: payment.amount,
    p_paid_at: payment.paidAt,
    p_method: payment.method,
    p_reference: payment.reference,
    p_evidence_url: payment.evidenceUrl,
    p_notes: payment.notes,
    p_payment_source: payment.paymentSource,
    p_idempotency_key: payment.idempotencyKey,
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

  const recorded = firstRow(data);
  const bundle = await loadInvoiceBundle(supabase, id);
  return NextResponse.json({ payment: recorded, invoice: bundle }, { status: 201 });
}
