import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import { loadInvoiceBundle, loadSettings } from "@/lib/platform-billing/server";
import { renderPlatformReceiptPdf } from "@/lib/platform-billing/pdf";

type Params = { params: Promise<{ id: string; paymentId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, paymentId } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors) || !uuid({ paymentId }, "paymentId", errors)) {
    return NextResponse.json(
      { error: "Valid invoice and payment ids are required" },
      { status: 400 },
    );
  }

  const supabase = getServiceClient();
  const bundle = await loadInvoiceBundle(supabase, id);
  if (!bundle) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });

  const payment = bundle.payments.find((row) => row.id === paymentId);
  if (!payment) return NextResponse.json({ error: "Payment not found" }, { status: 404 });

  const [{ data: school }, settings] = await Promise.all([
    supabase
      .from("schools")
      .select("name, address, phone, email")
      .eq("id", bundle.invoice.school_id)
      .maybeSingle(),
    loadSettings(supabase),
  ]);

  // Balance at the moment this payment was made (back-dated payments included).
  const paidToDate = bundle.payments
    .filter(
      (row) =>
        row.voided_at === null &&
        new Date(row.paid_at).getTime() <= new Date(payment.paid_at).getTime(),
    )
    .reduce((sum, row) => sum + Number(row.amount), 0);
  const balanceAfter =
    Math.round((Number(bundle.invoice.total) - Math.round(paidToDate * 100) / 100) * 100) / 100;

  const buffer = await renderPlatformReceiptPdf({
    identity: {
      product_name: "SchoolAid",
      account_name: settings?.account_name ?? null,
      bank_name: settings?.bank_name ?? null,
      account_number: settings?.account_number ?? null,
      phone: settings?.phone ?? null,
      whatsapp: settings?.whatsapp ?? null,
      website: settings?.website ?? null,
      footer: settings?.invoice_footer ?? null,
    },
    school: {
      name: (school?.name as string | undefined) ?? "School",
      address: (school?.address as string | null | undefined) ?? null,
      phone: (school?.phone as string | null | undefined) ?? null,
      email: (school?.email as string | null | undefined) ?? null,
    },
    receipt: {
      number: payment.receipt_number,
      paid_at: payment.paid_at,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      currency: bundle.invoice.currency,
    },
    invoice: {
      number: bundle.invoice.invoice_number ?? "DRAFT",
      period_label: bundle.invoice.period_label,
      total: Number(bundle.invoice.total),
      paid_to_date: Math.round(paidToDate * 100) / 100,
      balance_after: balanceAfter,
    },
    amount: Number(payment.amount),
  });

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${payment.receipt_number}.pdf"`,
    },
  });
}
