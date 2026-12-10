import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { reviewDevelopmentalSubmission, approveAndPublishDevelopmental } from "@/lib/developmental/service";

/**
 * POST /api/school-admin/developmental/review
 *
 * Approves or returns a submitted developmental class, mirroring the academic
 * approval step. Returning requires a reason; the teacher sees it on the class.
 */
export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    class_id?: unknown;
    term_id?: unknown;
    action?: unknown;
    reason?: unknown;
  } | null;

  const classId = typeof body?.class_id === "string" ? body.class_id : "";
  const action = body?.action === "return" ? "return" : "approve";
  const reason = typeof body?.reason === "string" ? body.reason : "";
  if (!classId) return NextResponse.json({ error: "class_id is required" }, { status: 400 });

  const supabase = getServiceClient();

  const { data: cls } = await supabase
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!cls) return NextResponse.json({ error: "Class not found" }, { status: 404 });

  let termId = typeof body?.term_id === "string" ? body.term_id : "";
  if (!termId) {
    const { data: term } = await supabase
      .from("academic_terms")
      .select("id")
      .eq("school_id", school_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!term) return NextResponse.json({ error: "There is no active term." }, { status: 400 });
    termId = term.id as string;
  }

  if (action === "approve") {
    const approved = await approveAndPublishDevelopmental(
      supabase,
      school_id,
      classId,
      termId,
      userId ?? null,
    );
    if (!approved.ok) return NextResponse.json({ error: approved.error }, { status: 400 });
    return NextResponse.json({
      status: "published",
      publication_version: approved.value.publicationVersion,
    });
  }

  const result = await reviewDevelopmentalSubmission(
    supabase,
    school_id,
    classId,
    termId,
    userId ?? null,
    "return",
    reason,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ status: result.value.status });
}
