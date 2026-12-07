import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Which report-card components a CBT owns for one class + subject + term.
 *
 * The manual Marks screen must not write to these, because a CBT card has ONE
 * source. The rule is deliberately narrow:
 *
 *   - a DRAFT or REVIEW paper does NOT lock its column. It is still being
 *     prepared, and the teacher must be able to enter that Test/CA by hand until
 *     the paper is actually published;
 *   - a PUBLISHED paper DOES lock it;
 *   - a paper that has already written a result into the column keeps locking it
 *     even if it is later unpublished (`cbt_score_links`): unpublishing does not
 *     delete the mark it pushed, so handing the column back to manual entry would
 *     let the two sources disagree.
 *
 * Archived papers own nothing.
 */
export async function cbtOwnedComponents(
  supabase: SupabaseClient,
  args: {
    schoolId: string;
    classId: string;
    subjectId: string | null;
    termId: string;
  },
): Promise<string[]> {
  const { schoolId, classId, subjectId, termId } = args;

  let query = supabase
    .from("cbt_assessments")
    .select("id, component_id, status")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .neq("status", "archived")
    .not("component_id", "is", null);

  query = subjectId ? query.eq("subject_id", subjectId) : query.is("subject_id", null);

  const { data: assessments } = await query;
  const rows = (assessments ?? []) as {
    id: string;
    component_id: string | null;
    status: string;
  }[];
  if (rows.length === 0) return [];

  const owned = new Set<string>(
    rows.filter((r) => r.status === "published" && r.component_id).map((r) => r.component_id as string),
  );

  // A result that has already been pushed keeps the column owned.
  const assessmentIds = rows.map((r) => r.id);
  const componentByAssessment = new Map(
    rows.map((r) => [r.id, r.component_id as string | null]),
  );

  const { data: attempts } = await supabase
    .from("cbt_attempts")
    .select("id, assessment_id")
    .eq("school_id", schoolId)
    .in("assessment_id", assessmentIds);

  const attemptRows = (attempts ?? []) as { id: string; assessment_id: string }[];
  if (attemptRows.length > 0) {
    const assessmentByAttempt = new Map(attemptRows.map((a) => [a.id, a.assessment_id]));
    const { data: links } = await supabase
      .from("cbt_score_links")
      .select("attempt_id")
      .eq("school_id", schoolId)
      .in("attempt_id", [...assessmentByAttempt.keys()]);

    for (const link of (links ?? []) as { attempt_id: string }[]) {
      const assessmentId = assessmentByAttempt.get(link.attempt_id);
      const componentId = assessmentId ? componentByAssessment.get(assessmentId) : null;
      if (componentId) owned.add(componentId);
    }
  }

  return [...owned];
}
