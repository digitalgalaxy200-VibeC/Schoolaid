import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  listDevelopmentalPublishing,
  publishDevelopmental,
  unpublishDevelopmental,
} from "@/lib/developmental/service";

/**
 * GET  /api/school-admin/developmental/publish — publish state per class
 * POST /api/school-admin/developmental/publish — publish or withdraw a class
 *
 * Publishing freezes each student's card and makes it downloadable from the
 * student portal. Withdrawing removes it again. Only the school admin may do
 * either; a teacher writes the ticks, the school issues the card.
 */
export async function GET() {
  const { authorized, school_id } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const data = await listDevelopmentalPublishing(getServiceClient(), school_id);
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    class_id?: unknown;
    term_id?: unknown;
    action?: unknown;
  } | null;

  const classId = typeof body?.class_id === "string" ? body.class_id : "";
  const action = body?.action === "unpublish" ? "unpublish" : "publish";
  if (!classId) {
    return NextResponse.json({ error: "class_id is required" }, { status: 400 });
  }

  const supabase = getServiceClient();

  let termId = typeof body?.term_id === "string" ? body.term_id : "";
  if (!termId) {
    const { data: term } = await supabase
      .from("academic_terms")
      .select("id")
      .eq("school_id", school_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!term) {
      return NextResponse.json({ error: "There is no active term." }, { status: 400 });
    }
    termId = term.id as string;
  }

  if (action === "unpublish") {
    const result = await unpublishDevelopmental(supabase, school_id, classId, termId);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({ unpublished: result.value.unpublished });
  }

  const result = await publishDevelopmental(supabase, school_id, classId, termId, userId ?? null);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({ published: true, students: result.value.students });
}
