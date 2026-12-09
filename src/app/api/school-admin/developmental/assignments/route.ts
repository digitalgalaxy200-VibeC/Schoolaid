import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { assignTemplateToClass, listClassAssignments } from "@/lib/developmental/service";
import { listResolvedReportCardPolicies } from "@/lib/report-card-policy";

/**
 * GET  /api/school-admin/developmental/assignments — classes, templates, and which
 *      class currently uses which template
 * POST /api/school-admin/developmental/assignments — assign or clear
 *
 * One template may be assigned to many classes (Playgroup, Nursery 1, Nursery 2);
 * one class has at most one assignment. Clearing an assignment puts that class
 * back on the academic card.
 */
export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();
  const [{ data: classes }, { data: templates }, assignments, resolved] = await Promise.all([
    supabase
      .from("classes")
      .select("id, name, grade_level, is_active")
      .eq("school_id", school_id)
      .order("name"),
    supabase
      .from("developmental_templates")
      .select("id, name, is_active")
      .eq("school_id", school_id)
      .eq("is_active", true)
      .order("name"),
    listClassAssignments(supabase, school_id),
    listResolvedReportCardPolicies(supabase, school_id),
  ]);

  return NextResponse.json({
    classes: classes ?? [],
    templates: templates ?? [],
    assignments,
    resolved,
  });
}

export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    class_id?: string;
    template_id?: string | null;
  };

  const classId = typeof body.class_id === "string" ? body.class_id : "";
  if (!classId) return NextResponse.json({ error: "class_id is required" }, { status: 400 });

  const supabase = getServiceClient();

  // The class must be this school's class.
  const { data: cls } = await supabase
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("school_id", school_id)
    .maybeSingle();
  if (!cls) return NextResponse.json({ error: "Class not found" }, { status: 404 });

  const templateId =
    typeof body.template_id === "string" && body.template_id.trim() !== ""
      ? body.template_id.trim()
      : null;

  if (templateId) {
    const { data: template } = await supabase
      .from("developmental_templates")
      .select("id")
      .eq("id", templateId)
      .eq("school_id", school_id)
      .maybeSingle();
    if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 });
  }

  const result = await assignTemplateToClass(
    supabase,
    school_id,
    userId ?? null,
    classId,
    templateId,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json(result.value);
}
