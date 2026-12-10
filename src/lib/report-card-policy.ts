import type { SupabaseClient } from "@supabase/supabase-js";
import { adoptPlatformTemplate } from "@/lib/developmental/adopt";

/**
 * Which report card design a class should use.
 *
 * THE RULE
 *   A school picks a design for a SECTION (an `academic_levels` row); its classes
 *   inherit it. A class may override the section, and the school may set a default
 *   for anything unassigned. Existing schools keep working through the legacy
 *   fallback chain, so introducing this table changed nobody's cards.
 *
 * PRECEDENCE
 *   class policy -> section policy -> school policy
 *   -> legacy class developmental assignment (`class_report_card_templates`)
 *   -> legacy grade-level academic assignment (`school_template_assignments`)
 *   -> built-in academic card
 *
 * The table may not exist yet on a database where migration 092 has not run. That
 * is treated as "no policies" rather than an error, so reads never break.
 */

export type PolicyFormat = "academic" | "developmental";
export type PolicyScope = "school" | "section" | "class";
export type PolicySource =
  | "class"
  | "section"
  | "school"
  | "legacy_developmental"
  | "legacy_academic"
  | "builtin";

export type ResolvedPolicy = {
  classId: string;
  academicLevelId: string | null;
  format: PolicyFormat;
  academicTemplateId: string | null;
  developmentalTemplateId: string | null;
  source: PolicySource;
};

export type ResolvedPolicyWithNames = ResolvedPolicy & {
  className: string;
  academicLevelName: string | null;
  gradeLevel: string | null;
};

type PolicyRow = {
  scope: PolicyScope;
  academic_level_id: string | null;
  class_id: string | null;
  format: PolicyFormat;
  academic_template_id: string | null;
  developmental_template_id: string | null;
};

type ClassRow = {
  id: string;
  name: string;
  grade_level: string | null;
  academic_level_id: string | null;
};

const POLICY_COLUMNS =
  "scope, academic_level_id, class_id, format, academic_template_id, developmental_template_id";

/** Resolve the design one class should use. */
export async function resolveReportCardPolicy(
  db: SupabaseClient,
  args: { schoolId: string; classId: string | null; gradeLevel?: string | null },
): Promise<ResolvedPolicy> {
  const { schoolId, classId } = args;

  let academicLevelId: string | null = null;
  let gradeLevel: string | null = null;

  if (classId) {
    const { data: cls } = await db
      .from("classes")
      .select("academic_level_id, grade_level")
      .eq("id", classId)
      .eq("school_id", schoolId)
      .maybeSingle();
    academicLevelId = (cls?.academic_level_id as string | null) ?? null;
    gradeLevel = (cls?.grade_level as string | null) ?? null;
  }
  if (!gradeLevel) gradeLevel = args.gradeLevel?.trim() || null;

  const { data: policyRows, error: policyError } = await db
    .from("report_card_policies")
    .select(POLICY_COLUMNS)
    .eq("school_id", schoolId)
    .eq("is_active", true);

  // A missing table (migration not applied) is "no policies", not a failure.
  const policies = policyError ? [] : ((policyRows ?? []) as PolicyRow[]);

  const fromPolicy = (policy: PolicyRow, source: PolicySource): ResolvedPolicy => ({
    classId: classId ?? "",
    academicLevelId,
    format: policy.format,
    academicTemplateId: policy.academic_template_id ?? null,
    developmentalTemplateId: policy.developmental_template_id ?? null,
    source,
  });

  if (classId) {
    const classPolicy = policies.find((p) => p.scope === "class" && p.class_id === classId);
    if (classPolicy) return fromPolicy(classPolicy, "class");

    if (academicLevelId) {
      const sectionPolicy = policies.find(
        (p) => p.scope === "section" && p.academic_level_id === academicLevelId,
      );
      if (sectionPolicy) return fromPolicy(sectionPolicy, "section");
    }
  }

  const schoolPolicy = policies.find((p) => p.scope === "school");
  if (schoolPolicy) return fromPolicy(schoolPolicy, "school");

  // Legacy: an explicit per-class developmental assignment.
  if (classId) {
    const { data: legacy } = await db
      .from("class_report_card_templates")
      .select("template_id")
      .eq("school_id", schoolId)
      .eq("class_id", classId)
      .is("session_id", null)
      .maybeSingle();
    const legacyTemplateId = (legacy?.template_id as string | null) ?? null;
    if (legacyTemplateId) {
      return {
        classId,
        academicLevelId,
        format: "developmental",
        academicTemplateId: null,
        developmentalTemplateId: legacyTemplateId,
        source: "legacy_developmental",
      };
    }
  }

  // Legacy: the grade-level academic assignment.
  if (gradeLevel) {
    const { data: assignment } = await db
      .from("school_template_assignments")
      .select("template_id")
      .eq("school_id", schoolId)
      .eq("grade_level", gradeLevel)
      .maybeSingle();
    const assignmentTemplateId = (assignment?.template_id as string | null) ?? null;
    if (assignmentTemplateId) {
      return {
        classId: classId ?? "",
        academicLevelId,
        format: "academic",
        academicTemplateId: assignmentTemplateId,
        developmentalTemplateId: null,
        source: "legacy_academic",
      };
    }
  }

  return {
    classId: classId ?? "",
    academicLevelId,
    format: "academic",
    academicTemplateId: null,
    developmentalTemplateId: null,
    source: "builtin",
  };
}

/** Resolve every class in the school in one pass (no per-class queries). */
export async function listResolvedReportCardPolicies(
  db: SupabaseClient,
  schoolId: string,
): Promise<ResolvedPolicyWithNames[]> {
  const [
    { data: classRows },
    { data: levelRows },
    { data: policyRows, error: policyError },
    { data: legacyDevRows },
    { data: legacyAcademicRows },
  ] = await Promise.all([
    db.from("classes").select("id, name, grade_level, academic_level_id").eq("school_id", schoolId),
    db.from("academic_levels").select("id, name").eq("school_id", schoolId),
    db
      .from("report_card_policies")
      .select(POLICY_COLUMNS)
      .eq("school_id", schoolId)
      .eq("is_active", true),
    db
      .from("class_report_card_templates")
      .select("class_id, template_id")
      .eq("school_id", schoolId)
      .is("session_id", null),
    db
      .from("school_template_assignments")
      .select("grade_level, template_id")
      .eq("school_id", schoolId),
  ]);

  const classes = (classRows ?? []) as ClassRow[];
  const policies = policyError ? [] : ((policyRows ?? []) as PolicyRow[]);
  const levelNames = new Map(
    ((levelRows ?? []) as Array<{ id: string; name: string }>).map((l) => [l.id, l.name] as const),
  );
  const legacyDevByClass = new Map(
    ((legacyDevRows ?? []) as Array<{ class_id: string; template_id: string }>).map(
      (r) => [r.class_id, r.template_id] as const,
    ),
  );
  const legacyAcademicByGrade = new Map(
    ((legacyAcademicRows ?? []) as Array<{ grade_level: string; template_id: string }>).map(
      (r) => [r.grade_level, r.template_id] as const,
    ),
  );

  const schoolPolicy = policies.find((p) => p.scope === "school") ?? null;

  const resolveFor = (cls: ClassRow): ResolvedPolicy => {
    const base = (
      format: PolicyFormat,
      academicTemplateId: string | null,
      developmentalTemplateId: string | null,
      source: PolicySource,
    ): ResolvedPolicy => ({
      classId: cls.id,
      academicLevelId: cls.academic_level_id,
      format,
      academicTemplateId,
      developmentalTemplateId,
      source,
    });

    const classPolicy = policies.find((p) => p.scope === "class" && p.class_id === cls.id);
    if (classPolicy) {
      return base(
        classPolicy.format,
        classPolicy.academic_template_id,
        classPolicy.developmental_template_id,
        "class",
      );
    }

    const sectionPolicy = cls.academic_level_id
      ? policies.find(
          (p) => p.scope === "section" && p.academic_level_id === cls.academic_level_id,
        )
      : undefined;
    if (sectionPolicy) {
      return base(
        sectionPolicy.format,
        sectionPolicy.academic_template_id,
        sectionPolicy.developmental_template_id,
        "section",
      );
    }

    if (schoolPolicy) {
      return base(
        schoolPolicy.format,
        schoolPolicy.academic_template_id,
        schoolPolicy.developmental_template_id,
        "school",
      );
    }

    const legacyDev = legacyDevByClass.get(cls.id);
    if (legacyDev) return base("developmental", null, legacyDev, "legacy_developmental");

    const legacyAcademic = cls.grade_level
      ? legacyAcademicByGrade.get(cls.grade_level)
      : undefined;
    if (legacyAcademic) return base("academic", legacyAcademic, null, "legacy_academic");

    return base("academic", null, null, "builtin");
  };

  return classes
    .map((cls) => ({
      ...resolveFor(cls),
      className: cls.name,
      academicLevelName: cls.academic_level_id
        ? levelNames.get(cls.academic_level_id) ?? null
        : null,
      gradeLevel: cls.grade_level,
    }))
    .sort((a, b) => a.className.localeCompare(b.className));
}

/** Create or replace the policy for one school/section/class target. */
export async function setReportCardPolicy(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  input: {
    scope: PolicyScope;
    academicLevelId?: string | null;
    classId?: string | null;
    format: PolicyFormat;
    academicTemplateId?: string | null;
    developmentalTemplateId?: string | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const academicLevelId = input.academicLevelId?.trim() || null;
  const classId = input.classId?.trim() || null;
  const academicTemplateId = input.academicTemplateId?.trim() || null;
  let developmentalTemplateId = input.developmentalTemplateId?.trim() || null;

  if (input.scope === "section") {
    if (!academicLevelId) return { ok: false, error: "A section must be selected." };
    const { data } = await db
      .from("academic_levels")
      .select("id")
      .eq("id", academicLevelId)
      .eq("school_id", schoolId)
      .maybeSingle();
    if (!data) return { ok: false, error: "Section not found in this school." };
  } else if (input.scope === "class") {
    if (!classId) return { ok: false, error: "A class must be selected." };
    const { data } = await db
      .from("classes")
      .select("id")
      .eq("id", classId)
      .eq("school_id", schoolId)
      .maybeSingle();
    if (!data) return { ok: false, error: "Class not found in this school." };
  }

  if (input.format === "academic") {
    if (!academicTemplateId) return { ok: false, error: "An academic design must be selected." };
    const { data } = await db
      .from("report_card_templates")
      .select("id")
      .eq("id", academicTemplateId)
      .eq("status", "published")
      .is("deleted_at", null)
      .maybeSingle();
    if (!data) return { ok: false, error: "That academic design is not available." };
  } else {
    // "Early Years" with no design picked means the SchoolAid default. The school
    // gets its own copy, so it can customize later without ever being forced to
    // choose a template up front — and choosing a design stays optional.
    if (!developmentalTemplateId) {
      const { data: starter } = await db
        .from("developmental_templates")
        .select("id")
        .eq("is_platform", true)
        .eq("is_active", true)
        .is("deleted_at", null)
        .order("created_at")
        .limit(1)
        .maybeSingle();

      if (!starter?.id) {
        return { ok: false, error: "The SchoolAid default developmental design is not available." };
      }

      const added = await adoptPlatformTemplate(db, schoolId, actorId, starter.id as string);
      if (!added.ok) return { ok: false, error: added.error };
      developmentalTemplateId = added.value.id;
    }

    const { data: template } = await db
      .from("developmental_templates")
      .select("id, school_id, is_platform, is_active, deleted_at")
      .eq("id", developmentalTemplateId)
      .maybeSingle();

    if (!template || template.deleted_at || template.is_active === false) {
      return { ok: false, error: "That developmental design is not available." };
    }

    if (template.is_platform) {
      // The platform default is used directly by choosing it. The school gets its
      // own copy (with the default categories and statements) so customizing it
      // never changes another school's card.
      const adopted = await adoptPlatformTemplate(db, schoolId, actorId, developmentalTemplateId);
      if (!adopted.ok) return { ok: false, error: adopted.error };
      developmentalTemplateId = adopted.value.id;
    } else if (template.school_id !== schoolId) {
      return { ok: false, error: "That developmental design is not available." };
    }
  }

  // Partial unique indexes mean `upsert` cannot target them safely; replace the
  // exact target explicitly.
  let delQuery = db
    .from("report_card_policies")
    .delete()
    .eq("school_id", schoolId)
    .eq("scope", input.scope);
  if (input.scope === "section" && academicLevelId) {
    delQuery = delQuery.eq("academic_level_id", academicLevelId);
  } else if (input.scope === "class" && classId) {
    delQuery = delQuery.eq("class_id", classId);
  }
  const { error: deleteError } = await delQuery;
  if (deleteError) return { ok: false, error: deleteError.message };

  const { error } = await db.from("report_card_policies").insert({
    school_id: schoolId,
    scope: input.scope,
    academic_level_id: input.scope === "section" ? academicLevelId : null,
    class_id: input.scope === "class" ? classId : null,
    format: input.format,
    academic_template_id: input.format === "academic" ? academicTemplateId : null,
    developmental_template_id:
      input.format === "developmental" ? developmentalTemplateId : null,
    created_by: actorId,
  });
  if (error) return { ok: false, error: `Could not save the policy: ${error.message}` };

  return { ok: true };
}

/** Remove the policy for one school/section/class target. */
export async function clearReportCardPolicy(
  db: SupabaseClient,
  schoolId: string,
  input: { scope: PolicyScope; academicLevelId?: string | null; classId?: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const academicLevelId = input.academicLevelId?.trim() || null;
  const classId = input.classId?.trim() || null;

  let query = db
    .from("report_card_policies")
    .delete()
    .eq("school_id", schoolId)
    .eq("scope", input.scope);
  if (input.scope === "section") {
    if (!academicLevelId) return { ok: false, error: "A section must be selected." };
    query = query.eq("academic_level_id", academicLevelId);
  } else if (input.scope === "class") {
    if (!classId) return { ok: false, error: "A class must be selected." };
    query = query.eq("class_id", classId);
  }

  const { error } = await query;
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
