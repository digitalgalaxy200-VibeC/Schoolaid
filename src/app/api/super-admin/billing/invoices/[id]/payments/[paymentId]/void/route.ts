import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, text, uuid } from "@/lib/validate";
import {
  firstRow,
  isPlatformBillingUnavailable,
  loadInvoiceBundle,
} from "@/lib/platform-billing/server";

type Params = { params: Promise<{ id: string; paymentId: string }> };

export async function POST(request: Request, { params }: Params) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id, paymentId } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors) || !uuid({ paymentId }, "paymentId", errors)) {
    return NextResponse.json(
      { error: "Valid invoice and payment ids are required" },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const reason = text(body, "reason", errors, { required: true, min: 5, max: 1000 });
  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { data: payment } = await supabase
    .from("platform_invoice_payments")
    .select("invoice_id")
    .eq("id", paymentId)
    .maybeSingle();
  if (!payment || payment.invoice_id !== id) {
    return NextResponse.json({ error: "Payment not found on this invoice" }, { status: 404 });
  }

  const { data, error } = await supabase.rpc("platform_void_payment", {
    p_payment_id: paymentId,
    p_reason: reason,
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

  const bundle = await loadInvoiceBundle(supabase, id);
  return NextResponse.json({ payment: firstRow(data), invoice: bundle });
}
