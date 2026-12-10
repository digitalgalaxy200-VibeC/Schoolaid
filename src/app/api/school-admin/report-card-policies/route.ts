import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  clearReportCardPolicy,
  listResolvedReportCardPolicies,
  setReportCardPolicy,
  type PolicyFormat,
  type PolicyScope,
} from "@/lib/report-card-policy";

/**
 * GET  /api/school-admin/report-card-policies — sections, designs, policies and
 *      the resolved policy for every class.
 * POST /api/school-admin/report-card-policies — save or clear one policy.
 *
 * A policy assigns a design to a section (or a class override), so a school no
 * longer configures every class by hand.
 */
export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getServiceClient();

  const [levelsRes, classesRes, academicRes, devSchoolRes, devPlatformRes, policyRes] =
    await Promise.all([
      supabase
        .from("academic_levels")
        .select("id, name, display_order")
        .eq("school_id", school_id)
        .order("display_order"),
      supabase
        .from("classes")
        .select("id, name, grade_level, academic_level_id")
        .eq("school_id", school_id)
        .order("name"),
      supabase
        .from("report_card_templates")
        .select("id, name, status")
        .eq("status", "published")
        .is("deleted_at", null)
        .order("name"),
      supabase
        .from("developmental_templates")
        .select("id, name")
        .eq("school_id", school_id)
        .eq("is_platform", false)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name"),
      supabase
        .from("developmental_templates")
        .select("id, name")
        .eq("is_platform", true)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("name"),
      supabase
        .from("report_card_policies")
        .select(
          "id, scope, academic_level_id, class_id, format, academic_template_id, developmental_template_id",
        )
        .eq("school_id", school_id)
        .eq("is_active", true),
    ]);

  // The migration may not be applied yet; that is a "not enabled" state, not a 500.
  const tableReady = !policyRes.error;
  const policies = tableReady ? policyRes.data ?? [] : [];

  const classesByLevel = new Map<
    string,
    Array<{ id: string; name: string; grade_level: string | null }>
  >();
  for (const cls of classesRes.data ?? []) {
    const levelId = cls.academic_level_id as string | null;
    if (!levelId) continue;
    const list = classesByLevel.get(levelId) ?? [];
    list.push({
      id: cls.id as string,
      name: cls.name as string,
      grade_level: (cls.grade_level as string | null) ?? null,
    });
    classesByLevel.set(levelId, list);
  }

  const sections = (levelsRes.data ?? []).map((level) => ({
    id: level.id as string,
    name: level.name as string,
    classes: classesByLevel.get(level.id as string) ?? [],
  }));

  // Classes that belong to no section still need somewhere to be seen, otherwise a
  // school with no academic levels would have no way to override them.
  const unassignedClasses = (classesRes.data ?? [])
    .filter((cls) => !cls.academic_level_id)
    .map((cls) => ({
      id: cls.id as string,
      name: cls.name as string,
      grade_level: (cls.grade_level as string | null) ?? null,
    }));

  const resolved = tableReady ? await listResolvedReportCardPolicies(supabase, school_id) : [];

  // The platform default is listed first so a school can choose it without being
  // told to "add" anything. Selecting it makes the API create the school's own
  // copy (see setReportCardPolicy).
  const developmentalDesigns = [
    ...(devPlatformRes.data ?? []).map((design) => ({
      id: design.id as string,
      name: `${design.name} (Default)`,
      is_platform: true,
    })),
    ...(devSchoolRes.data ?? []).map((design) => ({
      id: design.id as string,
      name: design.name as string,
      is_platform: false,
    })),
  ];

  return NextResponse.json({
    tableReady,
    sections,
    unassignedClasses,
    academicDesigns: academicRes.data ?? [],
    developmentalDesigns,
    schoolPolicy: policies.find((p) => p.scope === "school") ?? null,
    sectionPolicies: policies.filter((p) => p.scope === "section"),
    classPolicies: policies.filter((p) => p.scope === "class"),
    resolved,
  });
}

export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    scope?: unknown;
    academic_level_id?: unknown;
    class_id?: unknown;
    format?: unknown;
    academic_template_id?: unknown;
    developmental_template_id?: unknown;
    action?: unknown;
  };

  const scope = body.scope;
  if (scope !== "school" && scope !== "section" && scope !== "class") {
    return NextResponse.json({ error: "A valid scope is required." }, { status: 400 });
  }

  const target = {
    scope: scope as PolicyScope,
    academicLevelId: typeof body.academic_level_id === "string" ? body.academic_level_id : null,
    classId: typeof body.class_id === "string" ? body.class_id : null,
  };

  const supabase = getServiceClient();

  if (body.action === "clear") {
    const result = await clearReportCardPolicy(supabase, school_id, target);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ success: true });
  }

  const format = body.format;
  if (format !== "academic" && format !== "developmental") {
    return NextResponse.json({ error: "A valid format is required." }, { status: 400 });
  }

  const result = await setReportCardPolicy(supabase, school_id, userId ?? null, {
    ...target,
    format: format as PolicyFormat,
    academicTemplateId:
      typeof body.academic_template_id === "string" ? body.academic_template_id : null,
    developmentalTemplateId:
      typeof body.developmental_template_id === "string"
        ? body.developmental_template_id
        : null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ success: true });
}
