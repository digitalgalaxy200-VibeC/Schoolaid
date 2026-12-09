import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import { loadInvoiceBundle, loadSettings } from "@/lib/platform-billing/server";
import { renderPlatformInvoicePdf } from "@/lib/platform-billing/pdf";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) {
    return NextResponse.json({ error: "A valid invoice id is required" }, { status: 400 });
  }

  const supabase = getServiceClient();
  const bundle = await loadInvoiceBundle(supabase, id);
  if (!bundle) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });

  const [{ data: school }, settings] = await Promise.all([
    supabase
      .from("schools")
      .select("name, address, phone, email")
      .eq("id", bundle.invoice.school_id)
      .maybeSingle(),
    loadSettings(supabase),
  ]);

  const buffer = await renderPlatformInvoicePdf({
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
    invoice: {
      number: bundle.invoice.invoice_number ?? "DRAFT",
      status: bundle.invoice.status,
      kind: bundle.invoice.kind,
      period_label: bundle.invoice.period_label,
      issued_at: bundle.invoice.issued_at,
      due_at: bundle.invoice.due_at,
      currency: bundle.invoice.currency,
      student_count: bundle.invoice.student_count,
      notes: bundle.invoice.notes,
      payment_status: bundle.invoice.payment_status,
    },
    lines: bundle.lines.map((line) => ({
      label: line.label,
      quantity: line.quantity,
      unit_amount: Number(line.unit_amount),
      amount: Number(line.amount),
      type: line.line_type,
    })),
    subtotal: Number(bundle.invoice.subtotal),
    adjustments_total: Number(bundle.invoice.adjustments_total),
    total: Number(bundle.invoice.total),
    amount_paid: Number(bundle.invoice.amount_paid),
    balance: Math.round((Number(bundle.invoice.total) - Number(bundle.invoice.amount_paid)) * 100) / 100,
  });

  const filename = `${bundle.invoice.invoice_number ?? "invoice"}.pdf`;
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${filename}"`,
    },
  });
}
