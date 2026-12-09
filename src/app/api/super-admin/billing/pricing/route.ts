import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, bool, number, objectList, oneOf, text } from "@/lib/validate";
import {
  isPlatformBillingUnavailable,
  loadPrices,
  loadSettings,
} from "@/lib/platform-billing/server";

const UNAVAILABLE =
  "Platform billing is not enabled on this database yet: migration 088 has not been applied.";

export async function GET(request: Request) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = getServiceClient();
  const [{ data, error }, settings] = await Promise.all([
    supabase
      .from("platform_feature_prices")
      .select("feature_key, label, description, billing_mode, amount, is_active")
      .order("feature_key"),
    loadSettings(supabase),
  ]);

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    currency: settings?.currency ?? "NGN",
    prices: (data ?? []).map((row) => ({ ...row, amount: Number(row.amount) })),
  });
}

export async function PUT(request: Request) {
  const { authorized, userId } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const errors = new ValidationErrors();
  const rows = objectList(body, "prices", errors, { required: true, min: 1, max: 100 });

  const parsed: Array<{
    feature_key: string;
    label: string;
    description: string | null;
    billing_mode: "per_student" | "fixed";
    amount: number;
    is_active: boolean;
  }> = [];

  (rows ?? []).forEach((row, index) => {
    const child = errors.child(`prices[${index}]`);
    const featureKey = text(row, "feature_key", child, { required: true, max: 80 });
    const label = text(row, "label", child, { required: true, max: 120 });
    const description = text(row, "description", child, { max: 300 });
    const mode = oneOf(row, "billing_mode", ["per_student", "fixed"] as const, child, {
      required: true,
    });
    const amount = number(row, "amount", child, { required: true, min: 0, max: 100000000 });
    const isActive = bool(row, "is_active", child) ?? true;

    if (featureKey && label && mode && amount !== null) {
      parsed.push({
        feature_key: featureKey,
        label,
        description,
        billing_mode: mode,
        amount,
        is_active: isActive,
      });
    }
  });

  if (!errors.ok) return NextResponse.json({ error: errors.summary() }, { status: 400 });

  const supabase = getServiceClient();
  const { error } = await supabase.from("platform_feature_prices").upsert(
    parsed.map((row) => ({ ...row, updated_by: userId })),
    { onConflict: "feature_key" },
  );

  if (error) {
    if (isPlatformBillingUnavailable(error)) {
      return NextResponse.json({ error: UNAVAILABLE }, { status: 503 });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const prices = await loadPrices(supabase);
  return NextResponse.json({ prices });
}
