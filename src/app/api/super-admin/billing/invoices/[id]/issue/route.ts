import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import {
  isPlatformBillingUnavailable,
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

  const supabase = getServiceClient();
  const { error } = await supabase.rpc("platform_issue_invoice", {
    p_invoice_id: id,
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
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const bundle = await loadInvoiceBundle(supabase, id);
  if (!bundle) return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  return NextResponse.json(bundle);
}
