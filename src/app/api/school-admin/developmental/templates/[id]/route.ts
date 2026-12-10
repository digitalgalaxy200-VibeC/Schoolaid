import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { deleteTemplate, loadTemplate, saveTemplate, setTemplateActive } from "@/lib/developmental/service";
import { parseTemplateInput } from "@/lib/developmental/validate";

type Params = { params: Promise<{ id: string }> };

/** GET / PUT / DELETE one developmental template. */
export async function GET(_request: Request, { params }: Params) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const template = await loadTemplate(getServiceClient(), school_id, id);
  if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 });
  return NextResponse.json({ template });
}

export async function PUT(request: Request, { params }: Params) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = await request.json().catch(() => null);
  const parsed = parseTemplateInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.errors[0], errors: parsed.errors }, { status: 400 });
  }

  const result = await saveTemplate(getServiceClient(), school_id, userId ?? null, parsed.value, id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ id: result.value.id });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const result = await deleteTemplate(getServiceClient(), school_id, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}

/**
 * PATCH /activate or deactivate. Content and ratings are kept either way; an
 * inactive template simply stops being assignable and its classes fall back to
 * the SchoolAid default.
 */
export async function PATCH(request: Request, { params }: Params) {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { is_active?: unknown };
  if (typeof body.is_active !== "boolean") {
    return NextResponse.json({ error: "is_active must be true or false" }, { status: 400 });
  }

  const result = await setTemplateActive(getServiceClient(), school_id, id, body.is_active);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result.value);
}
