import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { listTemplates, saveTemplate, adoptPlatformTemplate, duplicateTemplate } from "@/lib/developmental/service";
import { parseTemplateInput } from "@/lib/developmental/validate";

/**
 * GET  /api/school-admin/developmental/templates — this school's templates
 * POST /api/school-admin/developmental/templates — create one
 *
 * School-scoped by construction: `school_id` comes from the verified session, and
 * the service filters every query by it. A caller cannot address another school's
 * template even by guessing an id.
 */
export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const templates = await listTemplates(getServiceClient(), school_id);
  return NextResponse.json({ templates });
}

export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);

  // "Duplicate": always a NEW school-owned copy of a template the school can see
  // (the platform default or one of its own). Unlike the adopt path below, two
  // duplicates of the same source are two independent templates.
  const duplicateId =
    body && typeof (body as { duplicate_id?: unknown }).duplicate_id === "string"
      ? ((body as { duplicate_id: string }).duplicate_id)
      : null;
  if (duplicateId) {
    const requestedName =
      body && typeof (body as { name?: unknown }).name === "string"
        ? ((body as { name: string }).name)
        : undefined;
    const duplicated = await duplicateTemplate(
      getServiceClient(),
      school_id,
      userId ?? null,
      duplicateId,
      requestedName,
    );
    if (!duplicated.ok) return NextResponse.json({ error: duplicated.error }, { status: 400 });
    return NextResponse.json({ id: duplicated.value.id }, { status: 201 });
  }

  // "Add the Early Years design": copy the platform starter into this school, so
  // the school owns and edits it while the shelf it came from stays untouched.
  const fromPlatform =
    body && typeof (body as { from_platform_id?: unknown }).from_platform_id === "string"
      ? ((body as { from_platform_id: string }).from_platform_id)
      : null;
  if (fromPlatform) {
    const adopted = await adoptPlatformTemplate(
      getServiceClient(),
      school_id,
      userId ?? null,
      fromPlatform,
    );
    if (!adopted.ok) return NextResponse.json({ error: adopted.error }, { status: 400 });
    return NextResponse.json({ id: adopted.value.id }, { status: 201 });
  }

  const parsed = parseTemplateInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.errors[0], errors: parsed.errors }, { status: 400 });
  }

  const result = await saveTemplate(getServiceClient(), school_id, userId ?? null, parsed.value);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  return NextResponse.json({ id: result.value.id }, { status: 201 });
}
