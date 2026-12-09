import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { listPlatformTemplates } from "@/lib/developmental/service";

/**
 * GET /api/school-admin/developmental/designs — the platform designs a school may
 * add. Read-only: a school copies one into itself through
 * `POST /api/school-admin/developmental/templates` with `{ from_platform_id }`,
 * and edits its own copy. The shelf itself is written only by the super admin.
 */
export async function GET() {
  const { authorized } = await verifySchoolAdmin();
  if (!authorized) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const designs = await listPlatformTemplates(getServiceClient());
  return NextResponse.json({ designs });
}
