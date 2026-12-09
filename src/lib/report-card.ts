import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceClient } from "@/lib/supabase/service";
import type { ReportCardDesign } from "@/lib/types/report-card";

/** Resolve the teachers.id row for a profile, or null. */
export async function getTeacherByProfile(userId: string) {
  const supabase = getServiceClient();
  const { data } = await supabase.from("teachers").select("id").eq("profile_id", userId).single();
  return data;
}

/** True if teacher is an active class teacher of class_id. */
export async function isClassTeacher(school_id: string, teacher_id: string, class_id: string) {
  const supabase = getServiceClient();
  const { data } = await supabase
    .from("class_teachers")
    .select("id")
    .eq("school_id", school_id)
    .eq("teacher_id", teacher_id)
    .eq("class_id", class_id)
    .eq("is_active", true)
    .maybeSingle();
  return !!data;
}

/** Active term + session name, or null. */
export async function getActiveTerm(school_id: string) {
  const supabase = getServiceClient();
  const { data: term } = await supabase
    .from("academic_terms")
    .select("id, name, session_id")
    .eq("school_id", school_id)
    .eq("is_active", true)
    .maybeSingle();
  if (!term) return null;
  let session_name = "";
  if (term.session_id) {
    const { data: s } = await supabase.from("academic_sessions").select("name").eq("id", term.session_id).single();
    session_name = s?.name || "";
  }
  return { id: term.id, name: term.name, session_name };
}

/** Generic class->school template row resolution (components/grading/psychomotor/affective).
 *
 * The optional `db` lets a caller that already holds a client (and, in tests, a
 * fake one) reuse this resolution instead of re-implementing the class →
 * academic-level → school fallback chain. */
export async function resolveTemplateRows(
  school_id: string,
  class_id: string,
  linkTable: string,
  templateTable: string,
  rowsTable: string,
  orderBy = "display_order",
  db?: SupabaseClient,
): Promise<Record<string, unknown>[]> {
  const supabase = db ?? getServiceClient();
  const { data: link } = await supabase.from(linkTable).select("template_id").eq("class_id", class_id).maybeSingle();
  let templateId = link?.template_id;

  // Academic Level fallback (between class-specific and school default)
  if (!templateId) {
    const { data: cls } = await supabase.from("classes").select("academic_level_id").eq("id", class_id).single();
    if (cls?.academic_level_id) {
      const levelLinkTable = linkTable.replace("class_", "level_");
      const { data: levelLink } = await supabase.from(levelLinkTable).select("template_id").eq("level_id", cls.academic_level_id).maybeSingle();
      templateId = levelLink?.template_id;
    }
  }

  if (!templateId) {
    const { data: t } = await supabase.from(templateTable).select("id").eq("school_id", school_id).limit(1).maybeSingle();
    templateId = t?.id;
  }
  if (!templateId) return [];
  const { data: rows } = await supabase.from(rowsTable).select("*").eq("template_id", templateId).order(orderBy);
  return rows || [];
}

/** The built-in design, used whenever a school has assigned no template. */
export const DEFAULT_REPORT_CARD_COLORS = {
  primary: "#2748A9",
  accent: "#E78C20",
  text: "#1A1A1A",
};

/**
 * Merges a template's sections with the school's own per-section overrides.
 *
 * Pure and exported so the precedence rules are testable without a database:
 * a school config wins over the template for both `enabled` and the label, and
 * the result keeps the template's display order.
 */
export function mergeDesignSections(
  sections: Array<{
    section_key: string;
    label: string | null;
    display_order: number | null;
    is_enabled: boolean | null;
  }>,
  configs: Array<{
    section_key: string;
    is_enabled: boolean | null;
    custom_label: string | null;
  }>,
): ReportCardDesign["sections"] {
  const configByKey = new Map(configs.map((config) => [config.section_key, config]));

  return sections
    .slice()
    .sort((a, b) => Number(a.display_order ?? 0) - Number(b.display_order ?? 0))
    .map((section) => {
      const config = configByKey.get(section.section_key);
      const custom = config?.custom_label?.trim();
      return {
        key: section.section_key,
        label: custom || section.label || section.section_key,
        enabled: config ? config.is_enabled !== false : section.is_enabled !== false,
      };
    });
}

/**
 * The report-card design assigned to a class's grade level, or null.
 *
 * WHY GRADE LEVEL, NOT CLASS: the school-admin screen (`school_template_assignments`)
 * assigns a published design per `classes.grade_level`, so Nursery 1–3 can share
 * one design while the rest of the school uses another. A class with no
 * assignment (or a school that never assigned any) keeps the built-in card.
 *
 * Read-only and tolerant: a failed lookup returns null rather than breaking a
 * report card that could otherwise be printed.
 */
export async function resolveReportCardDesign(
  db: SupabaseClient | undefined,
  args: { schoolId: string; classId: string | null | undefined; gradeLevel?: string | null },
): Promise<ReportCardDesign | null> {
  const supabase = db ?? getServiceClient();

  let gradeLevel = args.gradeLevel?.trim() || null;
  if (!gradeLevel && args.classId) {
    const { data: cls } = await supabase
      .from("classes")
      .select("grade_level")
      .eq("id", args.classId)
      .eq("school_id", args.schoolId)
      .maybeSingle();
    gradeLevel = (cls?.grade_level as string | null) ?? null;
  }
  if (!gradeLevel) return null;

  const { data: assignment, error: assignmentError } = await supabase
    .from("school_template_assignments")
    .select("template_id")
    .eq("school_id", args.schoolId)
    .eq("grade_level", gradeLevel)
    .maybeSingle();
  if (assignmentError || !assignment?.template_id) return null;

  const templateId = assignment.template_id as string;
  const [{ data: template }, { data: sections }, { data: configs }] = await Promise.all([
    supabase.from("report_card_templates").select("id, name, colors").eq("id", templateId).maybeSingle(),
    supabase
      .from("report_card_template_sections")
      .select("section_key, label, display_order, is_enabled")
      .eq("template_id", templateId)
      .order("display_order"),
    supabase
      .from("school_template_configs")
      .select("section_key, is_enabled, custom_label")
      .eq("school_id", args.schoolId)
      .eq("template_id", templateId),
  ]);

  if (!template) return null;

  const rawColors = (template.colors ?? {}) as Record<string, unknown>;
  const pick = (key: keyof typeof DEFAULT_REPORT_CARD_COLORS) =>
    typeof rawColors[key] === "string" && (rawColors[key] as string).trim() !== ""
      ? (rawColors[key] as string)
      : DEFAULT_REPORT_CARD_COLORS[key];

  return {
    template_id: template.id as string,
    name: (template.name as string) ?? "Report card design",
    colors: { primary: pick("primary"), accent: pick("accent"), text: pick("text") },
    sections: mergeDesignSections(
      (sections ?? []) as Array<{
        section_key: string;
        label: string | null;
        display_order: number | null;
        is_enabled: boolean | null;
      }>,
      (configs ?? []) as Array<{
        section_key: string;
        is_enabled: boolean | null;
        custom_label: string | null;
      }>,
    ),
  };
}

/** Submission lock check — locked when pending_approval, approved, or published. */
export function isLocked(status: string | null | undefined) {
  return status === "pending_approval" || status === "approved" || status === "published";
}

/**
 * Report-card lock state for a class + term.
 *
 * PD-3: once a report card is PUBLISHED it is locked. A teacher cannot edit a
 * published report card. Corrections happen only after a School Admin retracts
 * the class, which opens a correction window and starts a correction cycle.
 * `pending_approval` and `approved` are also locked; `retracted` is editable.
 *
 * Moved here from `api/teacher/scores/route.ts` in Phase 19 so that CBT's
 * report-card integration reads the SAME lock as the manual score route. Two
 * implementations of "is this report card locked?" is precisely how CBT and
 * manual entry would end up disagreeing about whether a score may be written —
 * the failure being one path quietly overwriting a published result. The body is
 * unchanged; only its address is.
 */
export async function readReportCardLock(
  supabase: SupabaseClient,
  schoolId: string,
  classId: string | null,
  termId: string | null,
): Promise<{ locked: boolean; status: string | null; cycleId: string | null }> {
  if (!classId || !termId) return { locked: false, status: null, cycleId: null };

  const { data } = await supabase
    .from("report_card_submissions")
    .select("status, correction_cycle_id")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  const status = (data?.status as string) ?? null;
  const locked =
    status === "pending_approval" || status === "approved" || status === "published";

  return { locked, status, cycleId: (data?.correction_cycle_id as string) ?? null };
}

/**
 * True only when the class the student's published term_results belong to
 * has a PUBLISHED report_card_submissions row for that term. Uses the class_id
 * frozen on term_results at publish time (not the student's current class_id),
 * so a later promotion doesn't hide already-published results.
 */
export async function isTermApprovedForStudent(
  student_id: string,
  term_id: string,
): Promise<{ approved: boolean; classId: string | null }> {
  const supabase = getServiceClient();
  const { data: results } = await supabase
    .from("term_results")
    .select("class_id")
    .eq("student_id", student_id)
    .eq("term_id", term_id)
    .eq("published", true)
    .limit(1);
  const classId = results?.[0]?.class_id ?? null;
  if (!classId) return { approved: false, classId: null };

  const { data: submission } = await supabase
    .from("report_card_submissions")
    .select("status")
    .eq("class_id", classId)
    .eq("term_id", term_id)
    .maybeSingle();

  // Only published results are visible to students
  return { approved: submission?.status === "published", classId };
}

/** Check if results are retracted — for friendly student messaging */
export async function isTermRetractedForStudent(
  student_id: string,
  term_id: string,
): Promise<{ retracted: boolean; reason: string | null }> {
  const supabase = getServiceClient();
  const { data: results } = await supabase
    .from("term_results")
    .select("class_id")
    .eq("student_id", student_id)
    .eq("term_id", term_id)
    .eq("published", true)
    .limit(1);
  const classId = results?.[0]?.class_id ?? null;
  if (!classId) return { retracted: false, reason: null };

  const { data: submission } = await supabase
    .from("report_card_submissions")
    .select("status, retraction_reason")
    .eq("class_id", classId)
    .eq("term_id", term_id)
    .maybeSingle();

  if (submission?.status === "retracted") {
    return { retracted: true, reason: submission.retraction_reason || null };
  }
  return { retracted: false, reason: null };
}

/** All statuses in the report card lifecycle */
export const SUBMISSION_STATUSES = ["draft", "pending_approval", "approved", "published", "retracted", "returned"] as const;
export type SubmissionStatus = typeof SUBMISSION_STATUSES[number];

/** Human-readable labels for each status */
export const STATUS_LABELS: Record<SubmissionStatus, string> = {
  draft: "Draft",
  pending_approval: "Submitted",
  approved: "Approved",
  published: "Published",
  retracted: "Retracted",
  returned: "Returned",
};

/** Badge variant mapping for UI */
export const STATUS_BADGE_VARIANT: Record<SubmissionStatus, string> = {
  draft: "draft",
  pending_approval: "info",
  approved: "success",
  published: "success",
  retracted: "error",
  returned: "warning",
};
