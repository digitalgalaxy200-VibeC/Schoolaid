import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, oneOf, text } from "@/lib/validate";
import { isPlatformBillingUnavailable } from "@/lib/platform-billing/server";

const UNAVAILABLE =
  "Platform billing is not enabled on this database yet: migration 088 has not been applied.";

export async function GET(request: Request) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("platform_billing_settings")
    .select("*")
    .eq("singleton", true)
    .maybeSingle();

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data ?? null);
}

export async function PUT(request: Request) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const errors = new ValidationErrors();

  const currency = oneOf(body, "currency", ["NGN", "XOF"] as const, errors) ?? "NGN";
  const accountName = text(body, "account_name", errors, { max: 160 });
  const bankName = text(body, "bank_name", errors, { max: 160 });
  const accountNumber = text(body, "account_number", errors, { max: 80 });
  const phone = text(body, "phone", errors, { max: 60 });
  const whatsapp = text(body, "whatsapp", errors, { max: 60 });
  const website = text(body, "website", errors, { max: 200 });
  const invoicePrefix = text(body, "invoice_prefix", errors, { max: 12 });
  const invoiceFooter = text(body, "invoice_footer", errors, { max: 500 });
  const logoUrl = text(body, "logo_url", errors, { max: 500 });

  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { data, error } = await supabase
    .from("platform_billing_settings")
    .upsert(
      {
        singleton: true,
        currency,
        account_name: accountName,
        bank_name: bankName,
        account_number: accountNumber,
        phone,
        whatsapp,
        website,
        invoice_prefix: invoicePrefix ?? "SA",
        invoice_footer: invoiceFooter,
        logo_url: logoUrl,
        updated_by: userId,
      },
      { onConflict: "singleton" },
    )
    .select()
    .single();

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}
