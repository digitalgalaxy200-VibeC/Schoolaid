import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import {
  listDevelopmentalPublishing,
  publishDevelopmental,
  retractDevelopmental,
} from "@/lib/developmental/service";
import { decidePublication } from "@/lib/developmental/publication-lifecycle";
import type { SubmissionStatus } from "@/lib/developmental/publication-lifecycle";

/**
 * GET  /api/school-admin/developmental/publish — publish state per class
 * POST /api/school-admin/developmental/publish — issue, correct or retract
 *
 * Publishing is append-only: a correction issues a NEW publication version and
 * keeps the previous one as `superseded`. Retraction keeps the snapshot and
 * removes it from parent access. Both require a written reason and confirmation.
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
    correction_reason?: unknown;
    confirm?: unknown;
  } | null;

  const classId = typeof body?.class_id === "string" ? body.class_id : "";
  if (!classId) {
    return NextResponse.json({ error: "class_id is required" }, { status: 400 });
  }

  // `unpublish` is accepted as an alias for `retract`, but it no longer deletes.
  const action = body?.action === "retract" || body?.action === "unpublish" ? "retract" : "publish";
  const reason = typeof body?.correction_reason === "string" ? body.correction_reason : "";
  const confirm = body?.confirm === true;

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

  const { data: submission } = await supabase
    .from("developmental_submissions")
    .select("status, publication_version")
    .eq("school_id", school_id)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  const decision = decidePublication({
    status: (submission?.status as SubmissionStatus | undefined) ?? null,
    publicationVersion: Number(submission?.publication_version ?? 0),
    action,
    reason,
    confirm,
  });

  if (!decision.ok) {
    return NextResponse.json(
      { error: decision.error, code: decision.code },
      { status: decision.status },
    );
  }

  if (decision.mode === "retract") {
    const result = await retractDevelopmental(
      supabase,
      school_id,
      classId,
      termId,
      userId ?? null,
      reason,
    );
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({
      retracted: true,
      publication_version: result.value.publicationVersion,
    });
  }

  const result = await publishDevelopmental(
    supabase,
    school_id,
    classId,
    termId,
    userId ?? null,
    reason.trim() ? reason : null,
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  return NextResponse.json({
    published: true,
    mode: decision.mode,
    students: result.value.students,
    publication_version: result.value.publicationVersion,
  });
}
