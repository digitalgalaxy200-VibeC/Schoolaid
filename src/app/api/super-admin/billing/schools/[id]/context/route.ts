import { NextResponse } from "next/server";
import { verifySuperAdmin } from "@/lib/api-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { ValidationErrors, uuid } from "@/lib/validate";
import {
  isPlatformBillingUnavailable,
  loadSchoolContext,
} from "@/lib/platform-billing/server";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const { authorized } = await verifySuperAdmin(request);
  if (!authorized) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const errors = new ValidationErrors();
  if (!uuid({ id }, "id", errors)) {
    return NextResponse.json({ error: "A valid school id is required" }, { status: 400 });
  }

  const supabase = getServiceClient();
  const { error: probe } = await supabase
    .from("platform_invoices")
    .select("id", { head: true, count: "exact" })
    .limit(1);
  if (probe && isPlatformBillingUnavailable(probe)) {
    return NextResponse.json(
      {
        error:
          "Platform billing is not enabled on this database yet: migration 088 has not been applied.",
      },
      { status: 503 },
    );
  }

  const context = await loadSchoolContext(supabase, id);
  if (!context) return NextResponse.json({ error: "School not found" }, { status: 404 });

  return NextResponse.json(context);
}
