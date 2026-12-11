import { NextResponse } from "next/server";
import { verifySchoolAdmin } from "@/lib/school-auth";
import { getServiceClient } from "@/lib/supabase/service";
import { getActiveTerm } from "@/lib/report-card";
import { listResolvedReportCardPolicies } from "@/lib/report-card-policy";
import {
  approveAndPublishDevelopmental,
  reviewDevelopmentalSubmission,
} from "@/lib/developmental/service";
import { POST as actOnAcademicClass } from "../[classId]/route";

/**
 * POST /api/school-admin/report-card-review/bulk
 *
 * Runs the same review action on several classes at once, so a term with nine
 * classes is not nine identical clicks.
 *
 * IT DOES NOT REIMPLEMENT THE ACTION. An academic class is handed to the
 * per-class handler itself, so approval, publication, the frozen snapshot and the
 * audit trail are byte-for-byte what a single click does. Repeating that
 * arithmetic here is how two paths start disagreeing.
 *
 * Early Years classes have their own chain: approving issues the card, and
 * returning sends it back to the teacher.
 *
 * Each class is attempted independently and reported separately — one refusal
 * (say, a class that is not awaiting approval) must not undo the others.
 */

const MAX_CLASSES_PER_REQUEST = 25;

type BulkAction = "approve" | "publish" | "return";

type ClassResult = {
  classId: string;
  className: string | null;
  ok: boolean;
  status?: string;
  error?: string;
};

export async function POST(request: Request) {
  const { authorized, school_id, userId } = await verifySchoolAdmin();
  if (!authorized || !school_id || !userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { class_ids?: unknown; action?: unknown; return_reason?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const action = body.action;
  if (action !== "approve" && action !== "publish" && action !== "return") {
    return NextResponse.json(
      { error: "action must be approve, publish or return" },
      { status: 400 },
    );
  }

  const classIds = Array.isArray(body.class_ids)
    ? [...new Set(body.class_ids.filter((id): id is string => typeof id === "string" && id.length > 0))]
    : [];
  if (classIds.length === 0) {
    return NextResponse.json({ error: "Select at least one class" }, { status: 400 });
  }
  if (classIds.length > MAX_CLASSES_PER_REQUEST) {
    return NextResponse.json(
      { error: `Select no more than ${MAX_CLASSES_PER_REQUEST} classes at a time` },
      { status: 400 },
    );
  }

  const returnReason = typeof body.return_reason === "string" ? body.return_reason.trim() : "";
  if (action === "return" && !returnReason) {
    return NextResponse.json({ error: "A reason is required to return a class" }, { status: 400 });
  }

  const activeTerm = await getActiveTerm(school_id);
  if (!activeTerm) {
    return NextResponse.json({ error: "No active term configured" }, { status: 409 });
  }

  const supabase = getServiceClient();

  // Only classes in this school may be named.
  const { data: owned } = await supabase
    .from("classes")
    .select("id, name")
    .eq("school_id", school_id)
    .in("id", classIds);
  const ownedByName = new Map((owned ?? []).map((row) => [row.id as string, row.name as string]));

  const policies = await listResolvedReportCardPolicies(supabase, school_id);
  const developmental = new Set(
    policies.filter((policy) => policy.format === "developmental").map((policy) => policy.classId),
  );

  const results: ClassResult[] = [];

  for (const classId of classIds) {
    const className = ownedByName.get(classId) ?? null;

    if (!className) {
      results.push({ classId, className, ok: false, error: "Class not found in this school" });
      continue;
    }

    try {
      if (developmental.has(classId)) {
        if (action === "publish") {
          results.push({
            classId,
            className,
            ok: false,
            error: "Early Years cards are published when they are approved.",
          });
          continue;
        }

        if (action === "approve") {
          const outcome = await approveAndPublishDevelopmental(
            supabase,
            school_id,
            classId,
            activeTerm.id,
            userId,
          );
          results.push(
            outcome.ok
              ? { classId, className, ok: true, status: "published" }
              : { classId, className, ok: false, error: outcome.error },
          );
          continue;
        }

        const outcome = await reviewDevelopmentalSubmission(
          supabase,
          school_id,
          classId,
          activeTerm.id,
          userId,
          "return",
          returnReason,
        );
        results.push(
          outcome.ok
            ? { classId, className, ok: true, status: "returned" }
            : { classId, className, ok: false, error: outcome.error },
        );
        continue;
      }

      // Academic: the same handler a single click uses.
      const single = await actOnAcademicClass(
        new Request(request.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie: request.headers.get("cookie") ?? "" },
          body: JSON.stringify({ action, return_reason: returnReason }),
        }),
        { params: Promise.resolve({ classId }) },
      );
      const payload = await single.json().catch(() => ({}));
      results.push(
        single.ok
          ? { classId, className, ok: true, status: payload.status }
          : { classId, className, ok: false, error: payload.error || "The action was refused" },
      );
    } catch (error) {
      results.push({
        classId,
        className,
        ok: false,
        error: error instanceof Error ? error.message : "The action failed",
      });
    }
  }

  return NextResponse.json({
    results,
    succeeded: results.filter((row) => row.ok).length,
    failed: results.filter((row) => !row.ok).length,
  });
}
