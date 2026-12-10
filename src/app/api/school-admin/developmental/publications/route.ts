import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { listDevelopmentalPublicationHistory } from "@/lib/developmental/service";

/**
 * GET /api/school-admin/developmental/publications?class_id=&term_id=
 *
 * Every issued version of one class's developmental card for one term, newest
 * first. Includes superseded and retracted versions — this is the administrative
 * history the school keeps; parents never see it.
 */
export async function GET(request: Request) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(request.url);
  const classId = url.searchParams.get("class_id") ?? "";
  const termId = url.searchParams.get("term_id") ?? "";
  if (!classId || !termId) {
    return NextResponse.json(
      { error: "class_id and term_id are required" },
      { status: 400 },
    );
  }

  const supabase = getServiceClient();

  const { data: cls } = await supabase
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!cls) return NextResponse.json({ error: "Class not found" }, { status: 404 });

  const publications = await listDevelopmentalPublicationHistory(
    supabase,
    school_id,
    classId,
    termId,
  );

  return NextResponse.json({ publications });
}
