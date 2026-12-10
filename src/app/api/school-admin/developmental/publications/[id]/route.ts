import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { loadDevelopmentalPublicationCard } from "@/lib/developmental/service";

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/school-admin/developmental/publications/{id}
 *
 * One frozen card, including superseded and retracted versions, so an
 * administrator can open or download a historical report exactly as it was
 * issued. School-scoped in the query itself.
 */
export async function GET(_request: Request, { params }: Params) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const card = await loadDevelopmentalPublicationCard(
    getServiceClient(),
    school_id,
    id,
  );
  if (!card) return NextResponse.json({ error: "Publication not found" }, { status: 404 });

  return NextResponse.json({ card });
}
