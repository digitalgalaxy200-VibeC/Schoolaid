import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { listTemplates, saveTemplate } from "@/lib/developmental/service";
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
