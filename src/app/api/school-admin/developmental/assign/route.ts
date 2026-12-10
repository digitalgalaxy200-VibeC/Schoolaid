import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  clearReportCardPolicy,
  setReportCardPolicy,
} from "@/lib/report-card-policy";

/**
 * POST /api/school-admin/developmental/assign
 * { template_id, class_ids: string[] }
 *
 * Assigns ONE developmental template to a set of classes, and unassigns it from
 * any class that currently points at it but is no longer in the list. This is
 * the class-scope policy, so it beats the section and school defaults and is the
 * same record the Report card designs screen writes.
 */
export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    template_id?: unknown;
    class_ids?: unknown;
  } | null;

  const templateId = typeof body?.template_id === "string" ? body.template_id : "";
  if (!templateId) {
    return NextResponse.json({ error: "template_id is required" }, { status: 400 });
  }

  const requested = Array.isArray(body?.class_ids)
    ? (body.class_ids as unknown[]).filter((id): id is string => typeof id === "string")
    : [];

  const supabase = getServiceClient();

  const { data: template } = await supabase
    .from("developmental_templates")
    .select("id, school_id, is_active, is_platform")
    .eq("id", templateId)
    .maybeSingle();
  if (
    !template ||
    template.is_platform ||
    template.school_id !== school_id ||
    template.is_active === false
  ) {
    return NextResponse.json({ error: "That template is not available." }, { status: 404 });
  }

  const unique = [...new Set(requested)];
  if (unique.length > 0) {
    const { data: owned } = await supabase
      .from("classes")
      .select("id")
      .eq("school_id", school_id)
      .in("id", unique);
    if ((owned ?? []).length !== unique.length) {
      return NextResponse.json(
        { error: "One or more classes do not belong to this school." },
        { status: 400 },
      );
    }
  }

  const { data: existing } = await supabase
    .from("report_card_policies")
    .select("class_id")
    .eq("school_id", school_id)
    .eq("scope", "class")
    .eq("developmental_template_id", templateId);

  const existingIds = new Set(
    (existing ?? [])
      .map((row) => row.class_id as string | null)
      .filter((id): id is string => Boolean(id)),
  );
  const selected = new Set(unique);

  let cleared = 0;
  for (const classId of existingIds) {
    if (selected.has(classId)) continue;
    const result = await clearReportCardPolicy(supabase, school_id, {
      scope: "class",
      classId,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    cleared += 1;
  }

  let assigned = 0;
  for (const classId of selected) {
    const result = await setReportCardPolicy(supabase, school_id, userId ?? null, {
      scope: "class",
      classId,
      format: "developmental",
      developmentalTemplateId: templateId,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    assigned += 1;
  }

  return NextResponse.json({ assigned, cleared });
}
