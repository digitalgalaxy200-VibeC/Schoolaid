import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { readFinanceEntitlement } from "@/lib/finance/entitlement";

/**
 * GET /api/school-admin/finance/status → `{ enabled }`
 *
 * A tiny entitlement probe for the school-admin navigation and dashboard. Fails
 * closed, like every other feature check.
 */
export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const entitlement = await readFinanceEntitlement(getServiceClient(), school_id);
  return NextResponse.json({ enabled: entitlement.enabled });
}
