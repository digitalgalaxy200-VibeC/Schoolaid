import { NextResponse } from "next/server";
import { verifyTeacher } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { listTemplates } from "@/lib/developmental/service";
import { listResolvedReportCardPolicies } from "@/lib/report-card-policy";

/**
 * GET /api/teacher/developmental — the classes this teacher may assess.
 *
 * Only classes that (a) the teacher is the class teacher of and (b) have a
 * developmental template assigned. A subject teacher sees nothing here: the
 * developmental card is the class teacher's record of the child, not a subject
 * mark.
 */
export async function GET() {
  const { authorized, school_id, userId, all_classes } = await verifyTeacher();
  if (!authorized || !school_id || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();

  const { data: teacher } = await supabase
    .from("teachers")
    .select("id")
    .eq("profile_id", userId)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!teacher && !all_classes) {
    return NextResponse.json({ classes: [] });
  }

  const resolvedPolicies = await listResolvedReportCardPolicies(supabase, school_id);
  const assignments = resolvedPolicies
    .filter((r) => r.format === "developmental" && r.developmentalTemplateId)
    .map((r) => ({ class_id: r.classId, template_id: r.developmentalTemplateId! }));
  if (assignments.length === 0) return NextResponse.json({ classes: [], templates: [] });

  const templateByClass = new Map(assignments.map((a) => [a.class_id, a.template_id]));
  const classIds = [...templateByClass.keys()];

  let allowed = classIds;
  if (!all_classes) {
    const { data: classTeacherRows } = await supabase
      .from("class_teachers")
      .select("class_id")
      .eq("school_id", school_id)
      .eq("teacher_id", teacher!.id)
      .eq("is_active", true)
      .in("class_id", classIds);
    const owned = new Set((classTeacherRows ?? []).map((r) => r.class_id as string));
    allowed = classIds.filter((id) => owned.has(id));
  }

  if (allowed.length === 0) return NextResponse.json({ classes: [], templates: [] });

  const [{ data: classes }, templates] = await Promise.all([
    supabase
      .from("classes")
      .select("id, name, grade_level")
      .eq("school_id", school_id)
      .in("id", allowed)
      .order("name"),
    listTemplates(supabase, school_id),
  ]);

  return NextResponse.json({
    classes: (classes ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      grade_level: c.grade_level,
      template_id: templateByClass.get(c.id as string) ?? null,
    })),
    templates: templates.filter((t) => t.is_active),
  });
}
