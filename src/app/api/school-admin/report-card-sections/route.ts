import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { sectionOverrides } from "@/lib/report-card-sections";
import type { DesignSection, IncomingSection } from "@/lib/report-card-sections";

/**
 * The sections that make up one academic report card design.
 *
 * The Super Admin defines each design's sections (heading, order, default
 * on/off). A school may hide a section or rename its heading for its own copy
 * of that design. Overrides are stored per school + design, so one school never
 * sees another school's edit, and a design used by several schools keeps its
 * published defaults.
 *
 * Only rows that actually differ from the design defaults are stored. Clearing
 * an override therefore puts the design's own defaults back in charge.
 */

/**
 * A design can only be edited when it is published and not soft-deleted, which
 * mirrors what the school is allowed to select on the designs screen.
 */
async function findPublishedDesign(templateId: string) {
  const supabase = getServiceClient();
  const { data } = await supabase
    .from("report_card_templates")
    .select("id, name")
    .eq("id", templateId)
    .eq("status", "published")
    .is("deleted_at", null)
    .maybeSingle();
  return data as { id: string; name: string } | null;
}

export async function GET(request: Request) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const templateId = new URL(request.url).searchParams.get("template_id");
  if (!templateId) {
    return NextResponse.json({ error: "template_id is required" }, { status: 400 });
  }

  const design = await findPublishedDesign(templateId);
  if (!design) {
    return NextResponse.json({ error: "That design is not available." }, { status: 404 });
  }

  const supabase = getServiceClient();
  const [{ data: sections }, { data: configs }] = await Promise.all([
    supabase
      .from("report_card_template_sections")
      .select("section_key, label, display_order, is_enabled")
      .eq("template_id", templateId)
      .order("display_order"),
    supabase
      .from("school_template_configs")
      .select("section_key, is_enabled, custom_label")
      .eq("school_id", school_id)
      .eq("template_id", templateId),
  ]);

  return NextResponse.json({
    design: { id: design.id, name: design.name },
    sections: sections ?? [],
    configs: configs ?? [],
  });
}

export async function PUT(request: Request) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as {
    template_id?: unknown;
    configs?: unknown;
  };
  const templateId = typeof body.template_id === "string" ? body.template_id : "";
  if (!templateId) {
    return NextResponse.json({ error: "template_id is required" }, { status: 400 });
  }

  const design = await findPublishedDesign(templateId);
  if (!design) {
    return NextResponse.json({ error: "That design is not available." }, { status: 404 });
  }

  const supabase = getServiceClient();
  const { data: sections } = await supabase
    .from("report_card_template_sections")
    .select("section_key, label, is_enabled")
    .eq("template_id", templateId);

  const rows: {
    school_id: string;
    template_id: string;
    section_key: string;
    is_enabled: boolean;
    custom_label: string | null;
  }[] = [];

  const overrides = sectionOverrides(
    (sections ?? []) as DesignSection[],
    Array.isArray(body.configs) ? (body.configs as IncomingSection[]) : [],
  );

  for (const override of overrides) {
    rows.push({ school_id, template_id: templateId, ...override });
  }

  const { error: deleteError } = await supabase
    .from("school_template_configs")
    .delete()
    .eq("school_id", school_id)
    .eq("template_id", templateId);
  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  if (rows.length > 0) {
    const { error } = await supabase.from("school_template_configs").insert(rows);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
