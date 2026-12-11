import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CardRow,
  DevelopmentalCardTheme,
  DevelopmentalTemplate,
  RatingValue,
  Statement,
} from "./types";
import { DEFAULT_RATING_LABELS, buildCardRows, normalizeDevelopmentalTheme } from "./types";
import type { TemplateInput } from "./validate";
import { chooseDevelopmentalSource } from "./choice";
import { copyTemplateContent } from "./copy";
import { generateDevelopmentalRemark } from "./remark";
import { listResolvedReportCardPolicies, resolveReportCardPolicy } from "@/lib/report-card-policy";

type Saved<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Data access for the developmental report card.
 *
 * THE ONE RULE THAT SHAPES THIS FILE: editing a template must never destroy a
 * recorded rating. Statements are therefore never deleted and rating options are
 * never deleted — they are deactivated. A removed statement keeps the ticks that
 * pointed at it, so a report printed last term still resolves; it simply stops
 * appearing on new cards.
 *
 * Every function takes `schoolId` and filters by it. The API routes also verify
 * ownership, so a wrong id cannot cross tenants even if a caller guesses one.
 */

type TemplateRow = {
  id: string;
  school_id: string | null;
  name: string;
  description: string | null;
  is_active: boolean;
  version?: number | null;
  theme?: string | null;
};

export async function listTemplates(
  db: SupabaseClient,
  schoolId: string,
): Promise<
  Array<{
    id: string;
    name: string;
    description: string | null;
    is_active: boolean;
    version: number;
    theme: DevelopmentalCardTheme;
    category_count: number;
    statement_count: number;
    /** Classes whose resolved design is this template. */
    class_count: number;
    class_names: string[];
  }>
> {
  const { data: templates } = await db
    .from("developmental_templates")
    .select("id, name, description, is_active, created_at, version, theme")
    .eq("school_id", schoolId)
    .eq("is_platform", false)
    .order("created_at");

  if (!templates?.length) return [];

  const ids = templates.map((t) => t.id as string);

  const { data: categories } = await db
    .from("developmental_categories")
    .select("id, template_id")
    .eq("school_id", schoolId)
    .in("template_id", ids);

  const categoryIds = (categories ?? []).map((c) => c.id as string);
  const { data: statements } = categoryIds.length
    ? await db
        .from("developmental_statements")
        .select("id, category_id, is_active")
        .eq("school_id", schoolId)
        .in("category_id", categoryIds)
        .eq("is_active", true)
    : { data: [] as Array<{ id: string; category_id: string; is_active: boolean }> };

  const categoryToTemplate = new Map(
    (categories ?? []).map((c) => [c.id as string, c.template_id as string] as const),
  );

  const statementCount = new Map<string, number>();
  for (const statement of statements ?? []) {
    const templateId = categoryToTemplate.get(statement.category_id as string);
    if (!templateId) continue;
    statementCount.set(templateId, (statementCount.get(templateId) ?? 0) + 1);
  }

  // Which classes actually end up on each template, so the library can answer
  // "is anything using this?" without opening every class.
  const resolved = await listResolvedReportCardPolicies(db, schoolId);
  const classesByTemplate = new Map<string, string[]>();
  for (const row of resolved) {
    if (row.format !== "developmental" || !row.developmentalTemplateId) continue;
    const list = classesByTemplate.get(row.developmentalTemplateId) ?? [];
    list.push(row.className);
    classesByTemplate.set(row.developmentalTemplateId, list);
  }

  return templates.map((t) => ({
    id: t.id as string,
    name: t.name as string,
    description: (t.description as string | null) ?? null,
    is_active: Boolean(t.is_active),
    version: Number((t as { version?: number | null }).version ?? 1),
    theme: normalizeDevelopmentalTheme((t as { theme?: string | null }).theme),
    category_count: (categories ?? []).filter((c) => c.template_id === t.id).length,
    statement_count: statementCount.get(t.id as string) ?? 0,
    class_count: (classesByTemplate.get(t.id as string) ?? []).length,
    class_names: [...(classesByTemplate.get(t.id as string) ?? [])].sort((a, b) =>
      a.localeCompare(b),
    ),
  }));
}

/** Loads a template's children. `scopeSchoolId` null = platform rows (school_id NULL). */
async function hydrateTemplate(
  db: SupabaseClient,
  template: TemplateRow,
  scopeSchoolId: string | null,
): Promise<DevelopmentalTemplate> {
  const categoriesQuery = db
    .from("developmental_categories")
    .select("id, name, description, display_order, is_active")
    .eq("template_id", template.id)
    .order("display_order");
  const ratingsQuery = db
    .from("developmental_rating_options")
    .select("id, label, display_order, is_active")
    .eq("template_id", template.id)
    .order("display_order");

  const [{ data: categories }, { data: ratings }] = await Promise.all([
    scopeSchoolId ? categoriesQuery.eq("school_id", scopeSchoolId) : categoriesQuery,
    scopeSchoolId ? ratingsQuery.eq("school_id", scopeSchoolId) : ratingsQuery,
  ]);

  const categoryIds = (categories ?? []).map((c) => c.id as string);
  const statementsQuery = db
    .from("developmental_statements")
    .select("id, category_id, text, display_order, is_active")
    .in("category_id", categoryIds)
    .order("display_order");
  const { data: statements } = categoryIds.length
    ? await (scopeSchoolId ? statementsQuery.eq("school_id", scopeSchoolId) : statementsQuery)
    : { data: [] as Array<Record<string, unknown>> };

  const byCategory = new Map<string, Statement[]>();
  for (const statement of statements ?? []) {
    const key = statement.category_id as string;
    const list = byCategory.get(key) ?? [];
    list.push({
      id: statement.id as string,
      text: statement.text as string,
      display_order: Number(statement.display_order ?? 0),
      is_active: Boolean(statement.is_active),
    });
    byCategory.set(key, list);
  }

  return {
    id: template.id,
    school_id: template.school_id ?? "",
    name: template.name,
    description: template.description,
    is_active: template.is_active,
    version: Number(template.version ?? 1),
    theme: normalizeDevelopmentalTheme(template.theme),
    categories: (categories ?? []).map((c) => ({
      id: c.id as string,
      name: c.name as string,
      description: (c.description as string | null) ?? null,
      display_order: Number(c.display_order ?? 0),
      is_active: Boolean(c.is_active),
      statements: byCategory.get(c.id as string) ?? [],
    })),
    ratings: (ratings ?? []).map((r) => ({
      id: r.id as string,
      label: r.label as string,
      display_order: Number(r.display_order ?? 0),
      is_active: Boolean(r.is_active),
    })),
  };
}

export async function loadTemplate(
  db: SupabaseClient,
  schoolId: string,
  templateId: string,
): Promise<DevelopmentalTemplate | null> {
  const { data: template } = await db
    .from("developmental_templates")
    .select("id, school_id, name, description, is_active, version, theme")
    .eq("id", templateId)
    .eq("school_id", schoolId)
    .is("deleted_at", null)
    .maybeSingle<TemplateRow>();

  if (!template) return null;
  return hydrateTemplate(db, template, schoolId);
}

/**
 * The SchoolAid default design — the shelf every school falls back to.
 * Platform rows carry `school_id = NULL`, so this deliberately does not scope by
 * school; it only ever reads, and never exposes editing.
 */
export async function loadPlatformTemplate(
  db: SupabaseClient,
): Promise<DevelopmentalTemplate | null> {
  const { data: template } = await db
    .from("developmental_templates")
    .select("id, school_id, name, description, is_active, version, theme")
    .eq("is_platform", true)
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("created_at")
    .limit(1)
    .maybeSingle<TemplateRow>();

  if (!template) return null;
  return hydrateTemplate(db, template, null);
}

/**
 * Creates or replaces a template. Existing children are matched by id and
 * updated; children the payload no longer contains are DEACTIVATED, not deleted,
 * because a recorded rating points at them.
 */
export async function saveTemplate(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  input: TemplateInput,
  templateId?: string,
): Promise<Saved<{ id: string }>> {
  let id = templateId;

  if (id) {
    const { data: existing } = await db
      .from("developmental_templates")
      .select("id, version")
      .eq("id", id)
      .eq("school_id", schoolId)
      .maybeSingle();
    if (!existing) return { ok: false, error: "Template not found." };

    const { error } = await db
      .from("developmental_templates")
      .update({
        name: input.name,
        description: input.description,
        is_active: input.is_active,
        version: Number(existing.version ?? 1) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("school_id", schoolId);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data: created, error } = await db
      .from("developmental_templates")
      .insert({
        school_id: schoolId,
        name: input.name,
        description: input.description,
        is_active: input.is_active,
        created_by: actorId,
      })
      .select("id")
      .single();
    if (error || !created) return { ok: false, error: error?.message ?? "Could not create the template." };
    id = created.id as string;
  }

  // ── Rating options ────────────────────────────────────────────────────────
  const { data: existingRatings } = await db
    .from("developmental_rating_options")
    .select("id, label")
    .eq("school_id", schoolId)
    .eq("template_id", id);
  const existingRatingIds = new Set((existingRatings ?? []).map((r) => r.id as string));
  const keptRatingIds = new Set(input.ratings.map((r) => r.id).filter(Boolean) as string[]);

  for (const option of input.ratings) {
    if (option.id && existingRatingIds.has(option.id)) {
      await db
        .from("developmental_rating_options")
        .update({ label: option.label, display_order: option.display_order, is_active: true })
        .eq("id", option.id)
        .eq("school_id", schoolId);
    } else {
      await db.from("developmental_rating_options").insert({
        school_id: schoolId,
        template_id: id,
        label: option.label,
        display_order: option.display_order,
      });
    }
  }
  for (const existingId of existingRatingIds) {
    if (!keptRatingIds.has(existingId)) {
      await db
        .from("developmental_rating_options")
        .update({ is_active: false })
        .eq("id", existingId)
        .eq("school_id", schoolId);
    }
  }

  // ── Categories ────────────────────────────────────────────────────────────
  const { data: existingCategories } = await db
    .from("developmental_categories")
    .select("id")
    .eq("school_id", schoolId)
    .eq("template_id", id);
  const existingCategoryIds = new Set((existingCategories ?? []).map((c) => c.id as string));
  const keptCategoryIds = new Set(input.categories.map((c) => c.id).filter(Boolean) as string[]);

  const categoryIdByIndex: string[] = [];
  for (const [index, category] of input.categories.entries()) {
    if (category.id && existingCategoryIds.has(category.id)) {
      await db
        .from("developmental_categories")
        .update({
          name: category.name,
          description: category.description ?? null,
          display_order: category.display_order,
          is_active: category.is_active,
        })
        .eq("id", category.id)
        .eq("school_id", schoolId);
      categoryIdByIndex[index] = category.id;
    } else {
      const { data: created } = await db
        .from("developmental_categories")
        .insert({
          school_id: schoolId,
          template_id: id,
          name: category.name,
          description: category.description ?? null,
          display_order: category.display_order,
          is_active: category.is_active,
        })
        .select("id")
        .single();
      if (!created) return { ok: false, error: "Could not create a category." };
      categoryIdByIndex[index] = created.id as string;
    }
  }

  // ── Statements ────────────────────────────────────────────────────────────
  // Deactivate the orphans FIRST: the 12-active trigger rejects a thirteenth
  // insert, and a school replacing one statement for another must not trip it.
  const { data: existingStatements } = existingCategoryIds.size
    ? await db
        .from("developmental_statements")
        .select("id, category_id")
        .eq("school_id", schoolId)
        .in("category_id", [...existingCategoryIds])
    : { data: [] as Array<{ id: string; category_id: string }> };

  const keptStatementIds = new Set(
    input.categories.flatMap((c) => c.statements.map((s) => s.id)).filter(Boolean) as string[],
  );

  for (const statement of existingStatements ?? []) {
    if (!keptStatementIds.has(statement.id as string)) {
      await db
        .from("developmental_statements")
        .update({ is_active: false })
        .eq("id", statement.id)
        .eq("school_id", schoolId);
    }
  }

  const existingStatementIds = new Set((existingStatements ?? []).map((s) => s.id as string));

  for (const [index, category] of input.categories.entries()) {
    const categoryId = categoryIdByIndex[index];
    for (const [statementIndex, statement] of category.statements.entries()) {
      if (statement.id && existingStatementIds.has(statement.id)) {
        await db
          .from("developmental_statements")
          .update({
            text: statement.text,
            category_id: categoryId,
            display_order: statementIndex,
            is_active: statement.is_active,
          })
          .eq("id", statement.id)
          .eq("school_id", schoolId);
      } else {
        const { error } = await db.from("developmental_statements").insert({
          school_id: schoolId,
          category_id: categoryId,
          text: statement.text,
          display_order: statementIndex,
          is_active: statement.is_active,
        });
        if (error) return { ok: false, error: error.message };
      }
    }
  }

  // Deactivate categories the payload dropped, after their statements are known.
  for (const existingId of existingCategoryIds) {
    if (!keptCategoryIds.has(existingId)) {
      await db
        .from("developmental_categories")
        .update({ is_active: false })
        .eq("id", existingId)
        .eq("school_id", schoolId);
    }
  }

  return { ok: true, value: { id } };
}

export async function deleteTemplate(
  db: SupabaseClient,
  schoolId: string,
  templateId: string,
): Promise<Saved<{ id: string }>> {
  const [assignmentRes, categoryRes, policyRes] = await Promise.all([
    db
      .from("class_report_card_templates")
      .select("id, classes(name)")
      .eq("school_id", schoolId)
      .eq("template_id", templateId)
      .limit(1),
    db
      .from("developmental_categories")
      .select("id")
      .eq("school_id", schoolId)
      .eq("template_id", templateId),
    db
      .from("report_card_policies")
      .select("id")
      .eq("school_id", schoolId)
      .eq("developmental_template_id", templateId)
      .limit(1),
  ]);

  if (assignmentRes.data?.length) {
    return {
      ok: false,
      error: "This template is assigned to a class. Remove the assignment before deleting it.",
    };
  }

  // A section/class policy points at it. Deleting would silently remove that
  // assignment, so ask the school to choose another design first.
  if (policyRes.data?.length) {
    return {
      ok: false,
      error:
        "This design is in use by a section or class. Change that assignment before deleting it.",
    };
  }

  const categoryIds = (categoryRes.data ?? []).map((category) => category.id as string);
  const { data: statements } = categoryIds.length
    ? await db
        .from("developmental_statements")
        .select("id")
        .in("category_id", categoryIds)
    : { data: [] as Array<{ id: string }> };

  const statementIds = (statements ?? []).map((statement) => statement.id as string);
  if (statementIds.length) {
    const { count } = await db
      .from("developmental_ratings")
      .select("id", { count: "exact", head: true })
      .in("statement_id", statementIds);

    if ((count ?? 0) > 0) {
      return {
        ok: false,
        error:
          "This template has recorded ratings. Deactivate it instead — deleting would take those ratings with it.",
      };
    }
  }

  const { error } = await db
    .from("developmental_templates")
    .delete()
    .eq("id", templateId)
    .eq("school_id", schoolId);
  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { id: templateId } };
}

/**
 * The template a class must be assessed against, after the default fallback.
 *
 * Returns null only when the class is not developmental at all. A developmental
 * class always comes back with a template: its own assignment when that is still
 * usable, otherwise the SchoolAid default.
 */
export type ResolvedDevelopmentalTemplate = {
  template: DevelopmentalTemplate;
  templateId: string;
  templateName: string;
  source: "assigned" | "platform_default";
  reason: "assigned" | "no_assignment" | "assignment_unavailable";
  /** The template the policy pointed at, even when it was unusable. */
  assignedTemplateId: string | null;
};

export async function resolveDevelopmentalTemplateForClass(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
): Promise<ResolvedDevelopmentalTemplate | null> {
  const policy = await resolveReportCardPolicy(db, { schoolId, classId });
  if (policy.format !== "developmental") return null;

  const assignedTemplateId = policy.developmentalTemplateId ?? null;
  const assigned = assignedTemplateId
    ? await loadTemplate(db, schoolId, assignedTemplateId)
    : null;
  const assignedUsable = Boolean(assigned && assigned.is_active !== false);
  const platform = assignedUsable ? null : await loadPlatformTemplate(db);

  const choice = chooseDevelopmentalSource({
    format: policy.format,
    assignedTemplateId,
    assignedUsable,
    platformDefaultAvailable: Boolean(platform),
  });

  if (choice.kind === "none") return null;

  if (choice.source === "assigned" && assigned) {
    return {
      template: assigned,
      templateId: assigned.id,
      templateName: assigned.name,
      source: "assigned",
      reason: "assigned",
      assignedTemplateId,
    };
  }

  // chooseDevelopmentalSource only reaches here when a platform default exists.
  if (!platform) return null;
  return {
    template: platform,
    templateId: platform.id,
    templateName: platform.name,
    source: "platform_default",
    reason: choice.reason,
    assignedTemplateId,
  };
}


export async function listClassAssignments(
  db: SupabaseClient,
  schoolId: string,
): Promise<Array<{ class_id: string; template_id: string }>> {
  const { data } = await db
    .from("class_report_card_templates")
    .select("class_id, template_id")
    .eq("school_id", schoolId)
    .is("session_id", null);
  return (data ?? []).map((r) => ({
    class_id: r.class_id as string,
    template_id: r.template_id as string,
  }));
}

/** Assigns a template to a class, or clears the assignment when templateId is null. */
export async function assignTemplateToClass(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  classId: string,
  templateId: string | null,
): Promise<Saved<{ class_id: string; template_id: string | null }>> {
  // Both sides must belong to this school. The API checks too; this is the
  // second gate, because an assignment is a cross-table write.
  const { data: cls } = await db
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("school_id", schoolId)
    .maybeSingle();
  if (!cls) return { ok: false, error: "Class not found in this school." };

  if (templateId) {
    const { data: template } = await db
      .from("developmental_templates")
      .select("id")
      .eq("id", templateId)
      .eq("school_id", schoolId)
      .eq("is_platform", false)
      .eq("is_active", true)
      .is("deleted_at", null)
      .maybeSingle();
    if (!template) return { ok: false, error: "That template is not available in this school." };
  }

  await db
    .from("class_report_card_templates")
    .delete()
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .is("session_id", null);

  if (!templateId) return { ok: true, value: { class_id: classId, template_id: null } };

  const { error } = await db.from("class_report_card_templates").insert({
    school_id: schoolId,
    class_id: classId,
    template_id: templateId,
    created_by: actorId,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { class_id: classId, template_id: templateId } };
}

/**
 * Copies a template the school can see into a NEW school-owned template.
 *
 * Unlike adopting the default, this always creates a copy — two duplicates of the
 * same source are two independent templates. Categories, statements and rating
 * columns are copied with their order; the source is never modified.
 */
export async function duplicateTemplate(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  sourceId: string,
  name?: string,
): Promise<Saved<{ id: string }>> {
  const { data: source } = await db
    .from("developmental_templates")
    .select("id, name, description, is_platform, school_id, theme")
    .eq("id", sourceId)
    .is("deleted_at", null)
    .maybeSingle();

  if (!source) return { ok: false, error: "That design is not available." };
  const isPlatform = Boolean(source.is_platform);
  if (!isPlatform && source.school_id !== schoolId) {
    return { ok: false, error: "That design is not available." };
  }

  const copyName = ((name ?? "").trim() || `${source.name as string} (copy)`).slice(0, 120);

  const { data: created, error } = await db
    .from("developmental_templates")
    .insert({
      school_id: schoolId,
      source_platform_id: isPlatform ? (source.id as string) : null,
      name: copyName,
      description: (source.description as string | null) ?? null,
      is_active: true,
      is_platform: false,
      theme: normalizeDevelopmentalTheme(source.theme),
      created_by: actorId,
    })
    .select("id")
    .single();

  if (error || !created) {
    return { ok: false, error: error?.message ?? "Could not duplicate the template." };
  }

  const copied = await copyTemplateContent(db, schoolId, sourceId, created.id as string);
  if (!copied.ok) {
    await db.from("developmental_templates").delete().eq("id", created.id as string);
    return { ok: false, error: copied.error };
  }

  return { ok: true, value: { id: created.id as string } };
}

/**
 * Turns a template on or off.
 *
 * Deactivating never deletes content or ratings, and never touches a published
 * card. Classes still assigned to it fall back to the SchoolAid default, which is
 * the behaviour the product rule asks for.
 */
export async function setTemplateActive(
  db: SupabaseClient,
  schoolId: string,
  templateId: string,
  isActive: boolean,
): Promise<Saved<{ id: string; is_active: boolean }>> {
  const { data, error } = await db
    .from("developmental_templates")
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq("id", templateId)
    .eq("school_id", schoolId)
    .eq("is_platform", false)
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "Template not found." };
  return { ok: true, value: { id: data.id as string, is_active: isActive } };
}

export async function loadRatings(
  db: SupabaseClient,
  schoolId: string,
  studentId: string,
  termId: string,
): Promise<Record<string, string>> {
  const { data } = await db
    .from("developmental_ratings")
    .select("statement_id, rating_option_id")
    .eq("school_id", schoolId)
    .eq("student_id", studentId)
    .eq("term_id", termId);

  const map: Record<string, string> = {};
  for (const row of data ?? []) {
    map[row.statement_id as string] = row.rating_option_id as string;
  }
  return map;
}

/** Saves one student's ticks. One row per statement: the unique key does the rest. */
export async function saveRatings(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  studentId: string,
  termId: string,
  values: RatingValue[],
): Promise<Saved<{ saved: number }>> {
  if (values.length === 0) return { ok: true, value: { saved: 0 } };

  const rows = values.map((value) => ({
    school_id: schoolId,
    student_id: studentId,
    term_id: termId,
    statement_id: value.statement_id,
    rating_option_id: value.rating_option_id,
    created_by: actorId,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await db
    .from("developmental_ratings")
    .upsert(rows, { onConflict: "student_id,term_id,statement_id" });

  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { saved: rows.length } };
}

/**
 * The platform's shelf of designs — what the super admin curates and every school
 * may read. A platform template carries a name and its rating columns only; the
 * categories and statements belong to whichever school adopts it.
 */
export async function listPlatformTemplates(db: SupabaseClient) {
  // Lazy 60-day purge: a deleted design disappears for good the next time the
  // library is opened after its 60 days are up.
  await db.rpc("purge_soft_deleted_designs");

  const { data: templates } = await db
    .from("developmental_templates")
    .select("id, name, description, is_active, theme")
    .eq("is_platform", true)
    .is("deleted_at", null)
    .order("name");

  if (!templates?.length) return [];

  const ids = templates.map((t) => t.id as string);

  const [{ data: options }, { data: categories }] = await Promise.all([
    db
      .from("developmental_rating_options")
      .select("id, template_id, label, display_order")
      .in("template_id", ids)
      .eq("is_active", true)
      .order("display_order"),
    db
      .from("developmental_categories")
      .select("id, template_id, name, description, display_order, is_active")
      .in("template_id", ids)
      .eq("is_active", true)
      .order("display_order"),
  ]);

  const categoryIds = (categories ?? []).map((c) => c.id as string);
  const { data: statements } = categoryIds.length
    ? await db
        .from("developmental_statements")
        .select("id, category_id, text, display_order, is_active")
        .in("category_id", categoryIds)
        .eq("is_active", true)
        .order("display_order")
    : { data: [] as Array<Record<string, unknown>> };

  return templates.map((t) => ({
    id: t.id as string,
    name: t.name as string,
    description: (t.description as string | null) ?? null,
    is_active: Boolean(t.is_active),
    theme: normalizeDevelopmentalTheme((t as { theme?: string | null }).theme),
    ratings: (options ?? [])
      .filter((o) => o.template_id === t.id)
      .map((o) => o.label as string),
    rating_options: (options ?? [])
      .filter((o) => o.template_id === t.id)
      .map((o) => ({
        id: o.id as string,
        label: o.label as string,
        display_order: Number(o.display_order ?? 0),
        is_active: true,
      })),
    categories: (categories ?? [])
      .filter((c) => c.template_id === t.id)
      .map((category) => ({
        id: category.id as string,
        name: category.name as string,
        description: (category.description as string | null) ?? null,
        display_order: Number(category.display_order ?? 0),
        is_active: true,
        statements: (statements ?? [])
          .filter((statement) => statement.category_id === category.id)
          .map((statement) => ({
            id: statement.id as string,
            text: statement.text as string,
            display_order: Number(statement.display_order ?? 0),
            is_active: true,
          })),
      })),
  }));
}

// The adoption logic lives in its own module: the report-card policy resolver
// imports it, and importing it from this file would create an import cycle.
export { adoptPlatformTemplate } from "./adopt";

/**
 * Adds a design to the platform shelf. Like the seeded "Early Years" starter, it
 * carries a name and rating columns only — never categories or statements, which
 * belong to whichever school adopts it.
 */
export async function createPlatformTemplate(
  db: SupabaseClient,
  actorId: string | null,
  input: {
    name: string;
    description?: string | null;
    ratings?: string[];
    theme?: DevelopmentalCardTheme | string | null;
  },
): Promise<Saved<{ id: string }>> {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Give the design a name." };

  const { data: created, error } = await db
    .from("developmental_templates")
    .insert({
      school_id: null,
      name,
      description: input.description?.trim() || null,
      is_active: true,
      is_platform: true,
      theme: normalizeDevelopmentalTheme(input.theme),
      created_by: actorId,
    })
    .select("id")
    .single();

  if (error || !created) {
    return { ok: false, error: error?.message ?? "Could not create the design." };
  }

  const labels = (input.ratings?.length ? input.ratings : DEFAULT_RATING_LABELS)
    .map((label) => label.trim())
    .filter(Boolean);

  if (labels.length) {
    const { error: optionError } = await db.from("developmental_rating_options").insert(
      labels.map((label, index) => ({
        school_id: null,
        template_id: created.id as string,
        label,
        display_order: index,
        is_active: true,
      })),
    );
    if (optionError) return { ok: false, error: optionError.message };
  }

  return { ok: true, value: { id: created.id as string } };
}

/** Edits a platform design's name, description and rating columns. */
export async function updatePlatformTemplate(
  db: SupabaseClient,
  id: string,
  input: {
    name: string;
    description?: string | null;
    ratings?: string[];
    theme?: DevelopmentalCardTheme | string | null;
  },
): Promise<Saved<{ id: string }>> {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Give the design a name." };

  const { data: existing } = await db
    .from("developmental_templates")
    .select("id")
    .eq("id", id)
    .eq("is_platform", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { ok: false, error: "That design is not in the library." };

  const { error } = await db
    .from("developmental_templates")
    .update({
      name,
      description: input.description?.trim() || null,
      ...(input.theme !== undefined
        ? { theme: normalizeDevelopmentalTheme(input.theme) }
        : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  if (input.ratings) {
    const labels = input.ratings.map((label) => label.trim()).filter(Boolean);
    if (labels.length < 2) {
      return { ok: false, error: "Keep at least two rating columns." };
    }

    // Platform rating options hold no recorded ratings (schools rate against
    // their own copied options), so replacing them is safe.
    await db.from("developmental_rating_options").delete().eq("template_id", id);
    const { error: optionError } = await db.from("developmental_rating_options").insert(
      labels.map((label, index) => ({
        school_id: null,
        template_id: id,
        label,
        display_order: index,
        is_active: true,
      })),
    );
    if (optionError) return { ok: false, error: optionError.message };
  }

  return { ok: true, value: { id } };
}

/**
 * Soft-deletes a platform design. The row stays hidden but recoverable for 60
 * days, then `purge_soft_deleted_designs()` removes it for good.
 */
export async function deletePlatformTemplate(
  db: SupabaseClient,
  id: string,
): Promise<Saved<{ id: string; deleted_at: string }>> {
  const now = new Date().toISOString();
  const { data: existing } = await db
    .from("developmental_templates")
    .select("id")
    .eq("id", id)
    .eq("is_platform", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (!existing) return { ok: false, error: "That design is not in the library." };

  const { error } = await db
    .from("developmental_templates")
    .update({ deleted_at: now, is_active: false, updated_at: now })
    .eq("id", id);
  if (error) return { ok: false, error: error.message };

  return { ok: true, value: { id, deleted_at: now } };
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** A date-only string from Postgres (`2025-12-12`) as `12 Dec 2025`. */
function formatDate(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Active students in a class, exactly the roster the teacher's sheet shows. */
async function listClassStudents(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
): Promise<Array<{ id: string; name: string | null }>> {
  const { data } = await db
    .from("students")
    .select("id, profiles!inner(is_active, full_name)")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("profiles.is_active", true);
  return (data ?? []).map((s) => {
    const profile = Array.isArray(s.profiles) ? s.profiles[0] : s.profiles;
    return {
      id: s.id as string,
      name: (profile as { full_name?: string | null } | null)?.full_name ?? null,
    };
  });
}

/** The term's vacation and resumption dates, as the cards print them. */
export async function resolveTermDates(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
): Promise<{ vacation: string | null; resumption: string | null }> {
  // The School Admin sets these once, on Report Cards → Settings, and the
  // academic card prints them from there. Reading the same row keeps the two
  // cards in step; a school that records the dates per fee section still gets
  // them, because that is the fallback.
  const { data: settings } = await db
    .from("report_card_settings")
    .select("vacation_date, resumption_date")
    .eq("school_id", schoolId)
    .maybeSingle();

  const settingsVacation = formatDate(settings?.vacation_date);
  const settingsResumption = formatDate(settings?.resumption_date);
  if (settingsVacation && settingsResumption) {
    return { vacation: settingsVacation, resumption: settingsResumption };
  }

  const { data: cls } = await db
    .from("classes")
    .select("section_id")
    .eq("id", classId)
    .eq("school_id", schoolId)
    .maybeSingle();

  let section: { vacation_date: unknown; resumption_date: unknown } | null = null;
  if (cls?.section_id) {
    const { data } = await db
      .from("academic_sections")
      .select("vacation_date, resumption_date")
      .eq("id", cls.section_id)
      .maybeSingle();
    section = data ?? null;
  }

  if (!section || (!section.vacation_date && !section.resumption_date)) {
    const { data } = await db
      .from("academic_sections")
      .select("vacation_date, resumption_date")
      .eq("school_id", schoolId)
      .eq("term_id", termId)
      .limit(1)
      .maybeSingle();
    if (data) section = data;
  }

  return {
    vacation: settingsVacation ?? formatDate(section?.vacation_date),
    resumption: settingsResumption ?? formatDate(section?.resumption_date),
  };
}

/**
 * Publishes one class's developmental card for one term.
 *
 * The card is frozen here: each student gets their own row with the statement
 * text, the ticked column and the attendance as they are today. Editing the
 * template afterwards changes future cards, never an issued one.
 *
 * Republishing does NOT replace the old card. The database function keeps it as
 * `superseded`, marks it with the correction reason, and inserts the next
 * publication version. `reason` is required by the API on a correction.
 */
export async function publishDevelopmental(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
  reason: string | null = null,
): Promise<Saved<{ students: number; publicationVersion: number }>> {
  const resolved = await resolveDevelopmentalTemplateForClass(db, schoolId, classId);
  if (!resolved) {
    return { ok: false, error: "This class does not use a developmental report card." };
  }
  const { template, templateId } = resolved;

  // A fallback is not a failure, but it should leave a trace: the school may have
  // assigned a template that is now inactive or gone, and this card is being built
  // from the default instead. Best effort — never undo the publish for a log row.
  if (resolved.source === "platform_default") {
    const { error: auditError } = await db.from("report_card_audit_logs").insert({
      school_id: schoolId,
      class_id: classId,
      term_id: termId,
      user_id: actorId,
      action: "developmental_template_fallback",
      details: {
        reason: resolved.reason,
        assigned_template_id: resolved.assignedTemplateId,
        used_template_id: resolved.templateId,
        used_template_name: resolved.templateName,
      },
    });
    if (auditError) {
      console.error("[developmental/publish] fallback not audited:", auditError.message);
    }
  }

  const ratings = template.ratings
    .filter((r) => r.is_active !== false)
    .sort((a, b) => a.display_order - b.display_order);
  if (ratings.length === 0) {
    return { ok: false, error: "Add at least one rating column before publishing." };
  }

  const students = await listClassStudents(db, schoolId, classId);
  if (students.length === 0) {
    return { ok: false, error: "There are no students in this class." };
  }

  const studentIds = students.map((s) => s.id);

  const [
    { data: ratingRows },
    { data: attendanceRows },
    { data: teacherRows },
    { data: adminRows },
    dates,
  ] = await Promise.all([
    db
      .from("developmental_ratings")
      .select("student_id, statement_id, rating_option_id")
      .eq("school_id", schoolId)
      .eq("term_id", termId)
      .in("student_id", studentIds),
    db
      .from("attendance_records")
      .select("student_id, days_school_opened, days_present, days_absent")
      .eq("school_id", schoolId)
      .eq("term_id", termId)
      .in("student_id", studentIds),
    db
      .from("teacher_comments")
      .select("student_id, comment")
      .eq("school_id", schoolId)
      .eq("term_id", termId)
      .in("student_id", studentIds),
    db
      .from("school_admin_comments")
      .select("student_id, comment")
      .eq("school_id", schoolId)
      .eq("term_id", termId)
      .in("student_id", studentIds),
    resolveTermDates(db, schoolId, classId, termId),
  ]);

  const valuesByStudent = new Map<string, Record<string, string>>();
  for (const row of ratingRows ?? []) {
    const studentId = row.student_id as string;
    const values = valuesByStudent.get(studentId) ?? {};
    values[row.statement_id as string] = row.rating_option_id as string;
    valuesByStudent.set(studentId, values);
  }

  const attendanceByStudent = new Map(
    (attendanceRows ?? []).map((a) => [
      a.student_id as string,
      {
        daysOpened: (a.days_school_opened as number | null) ?? null,
        daysPresent: (a.days_present as number | null) ?? null,
        daysAbsent: (a.days_absent as number | null) ?? null,
      },
    ]),
  );
  const teacherByStudent = new Map(
    (teacherRows ?? []).map((r) => [r.student_id as string, (r.comment as string | null) ?? null]),
  );
  const adminByStudent = new Map(
    (adminRows ?? []).map((r) => [r.student_id as string, (r.comment as string | null) ?? null]),
  );

  const cards = students.map((student) => {
    const values = valuesByStudent.get(student.id) ?? {};
    const manualRemark = (adminByStudent.get(student.id) ?? "").trim();
    return {
      student_id: student.id,
      ratings: ratings.map((rating) => rating.label),
      rows: buildCardRows(template.categories, ratings, values),
      attendance: attendanceByStudent.get(student.id) ?? null,
      teacher_remark: teacherByStudent.get(student.id) ?? null,
      // The principal's remark is generated from the ticks at issue time unless
      // the School Admin wrote one manually, which always wins. There are no
      // marks to summarise in an Early Years card, so the ticks ARE the summary.
      principal_remark:
        manualRemark ||
        generateDevelopmentalRemark({
          categories: template.categories,
          ratings,
          values,
          attendance: attendanceByStudent.get(student.id) ?? null,
          childName: student.name,
        }),
      vacation: dates.vacation,
      resumption: dates.resumption,
    };
  });

  const { data, error } = await db.rpc("issue_developmental_publication", {
    p_school_id: schoolId,
    p_class_id: classId,
    p_term_id: termId,
    p_template_id: templateId,
    p_template_name: template.name,
    p_template_version: template.version ?? null,
    p_cards: cards,
    p_reason: reason && reason.trim() ? reason.trim() : null,
    p_actor: actorId,
  });

  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    value: { students: cards.length, publicationVersion: Number(data) },
  };
}

/**
 * Withdraws a class's card from parents WITHOUT deleting it.
 *
 * The snapshot becomes `retracted` — still visible to administrators, no longer
 * visible to parents — and the reason, actor and timestamp are recorded.
 */
export async function retractDevelopmental(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
  reason: string,
): Promise<Saved<{ publicationVersion: number }>> {
  const { data, error } = await db.rpc("retract_developmental_publication", {
    p_school_id: schoolId,
    p_class_id: classId,
    p_term_id: termId,
    p_actor: actorId,
    p_reason: reason.trim(),
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { publicationVersion: Number(data) } };
}

/**
 * A developmental submission is locked to the teacher once it leaves draft:
 * pending approval, approved, or already published. A returned class is editable
 * again; so is a retracted one, so a correction can be submitted.
 */
export function isDevelopmentalLocked(status: string | null | undefined): boolean {
  return status === "pending_approval" || status === "approved" || status === "published";
}

/** Moves a class from draft/returned to the School Admin's approval queue. */
export async function submitDevelopmentalForApproval(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
): Promise<Saved<{ status: string }>> {
  const { data: current } = await db
    .from("developmental_submissions")
    .select("status")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  const status = (current?.status as string | null) ?? "draft";
  if (status === "published") {
    return { ok: false, error: "This class is already published. Retract it before submitting again." };
  }
  if (status === "pending_approval") {
    return { ok: false, error: "This class is already waiting for approval." };
  }
  if (status === "approved") {
    return { ok: false, error: "This class is already approved and waiting to be published." };
  }

  const now = new Date().toISOString();
  const { error } = await db.from("developmental_submissions").upsert(
    {
      school_id: schoolId,
      class_id: classId,
      term_id: termId,
      status: "pending_approval",
      submitted_at: now,
      reviewed_by: null,
      reviewed_at: null,
      return_reason: null,
      updated_at: now,
    },
    { onConflict: "school_id,class_id,term_id" },
  );
  if (error) return { ok: false, error: error.message };

  if (actorId) {
    await db.from("report_card_audit_logs").insert({
      school_id: schoolId,
      class_id: classId,
      term_id: termId,
      user_id: actorId,
      action: "developmental_submit",
      details: { previous_status: status },
    });
  }

  return { ok: true, value: { status: "pending_approval" } };
}

/** Approves or returns a submitted class. */
export async function reviewDevelopmentalSubmission(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
  action: "approve" | "return",
  reason?: string | null,
): Promise<Saved<{ status: string }>> {
  const { data: current } = await db
    .from("developmental_submissions")
    .select("status")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  const status = (current?.status as string | null) ?? "";

  // Returning is allowed after approval as well: a class the admin has signed
  // off is still theirs to send back if a mistake turns up before it is issued,
  // and that must not require a retraction.
  if (action === "return") {
    if (!["pending_approval", "approved"].includes(status)) {
      return {
        ok: false,
        error:
          status === "published"
            ? "This card is published. Retract it first, then return it to the teacher."
            : "Only a submitted or approved class can be returned.",
      };
    }
  } else if (status !== "pending_approval") {
    return { ok: false, error: "Only a submitted class can be approved or returned." };
  }

  const trimmed = (reason ?? "").trim();
  if (action === "return" && trimmed.length < 3) {
    return { ok: false, error: "Give a reason of at least 3 characters when returning a class." };
  }

  const now = new Date().toISOString();
  const { error } = await db
    .from("developmental_submissions")
    .update({
      status: action === "approve" ? "approved" : "returned",
      reviewed_by: actorId,
      reviewed_at: now,
      return_reason: action === "return" ? trimmed : null,
      updated_at: now,
    })
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId);
  if (error) return { ok: false, error: error.message };

  if (actorId) {
    await db.from("report_card_audit_logs").insert({
      school_id: schoolId,
      class_id: classId,
      term_id: termId,
      user_id: actorId,
      action: action === "approve" ? "developmental_approve" : "developmental_return",
      details: action === "return" ? { reason: trimmed } : null,
    });
  }

  return { ok: true, value: { status: action === "approve" ? "approved" : "returned" } };
}

/**
 * Approve AND publish in one step.
 *
 * The School Admin's approval is the decision to issue the card, so there is no
 * separate publish click to forget. The publication is still versioned and kept
 * in history; this only removes the intermediate `approved` stop for new work.
 */
export async function approveAndPublishDevelopmental(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
): Promise<Saved<{ publicationVersion: number }>> {
  const { data: current } = await db
    .from("developmental_submissions")
    .select("status")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  if (current?.status !== "pending_approval") {
    return { ok: false, error: "Only a submitted class can be approved." };
  }

  const published = await publishDevelopmental(db, schoolId, classId, termId, actorId, null);
  if (!published.ok) return published;

  if (actorId) {
    await db.from("report_card_audit_logs").insert({
      school_id: schoolId,
      class_id: classId,
      term_id: termId,
      user_id: actorId,
      action: "developmental_approve_publish",
      details: { publication_version: published.value.publicationVersion },
    });
  }

  return { ok: true, value: { publicationVersion: published.value.publicationVersion } };
}

/** The publish state and fill level of every developmental class this term. */
export async function listDevelopmentalPublishing(
  db: SupabaseClient,
  schoolId: string,
): Promise<{
  term: { id: string; name: string } | null;
  classes: Array<{
    class_id: string;
    class_name: string;
    template_name: string;
    statements: number;
    students: number;
    rated: number;
    status:
      | "draft"
      | "returned"
      | "pending_approval"
      | "approved"
      | "published"
      | "retracted";
    publication_version: number;
    published_at: string | null;
    submitted_at: string | null;
    return_reason: string | null;
  }>;
}> {
  const { data: term } = await db
    .from("academic_terms")
    .select("id, name")
    .eq("school_id", schoolId)
    .eq("is_active", true)
    .maybeSingle();

  const resolvedPolicies = await listResolvedReportCardPolicies(db, schoolId);
  const assignments = resolvedPolicies
    .filter((r) => r.format === "developmental" && r.developmentalTemplateId)
    .map((r) => ({ class_id: r.classId, template_id: r.developmentalTemplateId! }));
  if (assignments.length === 0) return { term: term ?? null, classes: [] };

  const classIds = assignments.map((a) => a.class_id);
  const templateIds = [...new Set(assignments.map((a) => a.template_id))];

  const [{ data: classes }, { data: templates }, { data: categories }] = await Promise.all([
    db.from("classes").select("id, name").eq("school_id", schoolId).in("id", classIds),
    db
      .from("developmental_templates")
      .select("id, name")
      .eq("school_id", schoolId)
      .in("id", templateIds),
    db
      .from("developmental_categories")
      .select("id, template_id")
      .eq("school_id", schoolId)
      .eq("is_active", true)
      .in("template_id", templateIds),
  ]);

  const categoryIds = (categories ?? []).map((c) => c.id as string);
  const { data: statements } = categoryIds.length
    ? await db
        .from("developmental_statements")
        .select("id, category_id")
        .eq("school_id", schoolId)
        .eq("is_active", true)
        .in("category_id", categoryIds)
    : { data: [] as Array<{ id: string; category_id: string }> };

  const templateByCategory = new Map(
    (categories ?? []).map((c) => [c.id as string, c.template_id as string] as const),
  );
  const statementTemplate = new Map(
    (statements ?? []).map((s) => [
      s.id as string,
      templateByCategory.get(s.category_id as string) ?? null,
    ]),
  );
  const statementCount = new Map<string, number>();
  for (const statement of statements ?? []) {
    const templateId = templateByCategory.get(statement.category_id as string);
    if (!templateId) continue;
    statementCount.set(templateId, (statementCount.get(templateId) ?? 0) + 1);
  }

  const templateName = new Map((templates ?? []).map((t) => [t.id as string, t.name as string]));
  const className = new Map((classes ?? []).map((c) => [c.id as string, c.name as string]));
  const templateByClass = new Map(assignments.map((a) => [a.class_id, a.template_id] as const));

  const { data: students } = await db
    .from("students")
    .select("id, class_id, profiles!inner(is_active)")
    .eq("school_id", schoolId)
    .in("class_id", classIds)
    .eq("profiles.is_active", true);

  const studentsByClass = new Map<string, string[]>();
  for (const student of students ?? []) {
    const key = student.class_id as string;
    const list = studentsByClass.get(key) ?? [];
    list.push(student.id as string);
    studentsByClass.set(key, list);
  }

  const submissionsByClass = new Map<
    string,
    {
      status: string;
      publication_version: number;
      published_at: string | null;
      submitted_at: string | null;
      return_reason: string | null;
    }
  >();
  if (term?.id) {
    const { data: submissions } = await db
      .from("developmental_submissions")
      .select("class_id, status, publication_version, published_at, submitted_at, return_reason")
      .eq("school_id", schoolId)
      .eq("term_id", term.id);
    for (const submission of submissions ?? []) {
      submissionsByClass.set(submission.class_id as string, {
        status: submission.status as string,
        publication_version: Number(submission.publication_version ?? 0),
        published_at: (submission.published_at as string | null) ?? null,
        submitted_at: (submission.submitted_at as string | null) ?? null,
        return_reason: (submission.return_reason as string | null) ?? null,
      });
    }
  }

  const allStudentIds = [...studentsByClass.values()].flat();
  const { data: ratingRows } =
    term?.id && allStudentIds.length
      ? await db
          .from("developmental_ratings")
          .select("student_id, statement_id")
          .eq("school_id", schoolId)
          .eq("term_id", term.id)
          .in("student_id", allStudentIds)
      : { data: [] as Array<{ student_id: string; statement_id: string }> };

  const studentClass = new Map(
    (students ?? []).map((s) => [s.id as string, s.class_id as string] as const),
  );
  const ratedByClass = new Map<string, number>();
  for (const row of ratingRows ?? []) {
    const classId = studentClass.get(row.student_id as string);
    const templateId = statementTemplate.get(row.statement_id as string);
    if (!classId || !templateId || templateByClass.get(classId) !== templateId) continue;
    ratedByClass.set(classId, (ratedByClass.get(classId) ?? 0) + 1);
  }

  return {
    term: term ?? null,
    classes: assignments
      .map((assignment) => {
        const templateId = assignment.template_id;
        const submission = submissionsByClass.get(assignment.class_id);
        return {
          class_id: assignment.class_id,
          class_name: className.get(assignment.class_id) ?? "Unknown class",
          template_name: templateName.get(templateId) ?? "Unknown template",
          statements: statementCount.get(templateId) ?? 0,
          students: (studentsByClass.get(assignment.class_id) ?? []).length,
          rated: ratedByClass.get(assignment.class_id) ?? 0,
          status: (submission?.status ?? "draft") as
            | "draft"
            | "returned"
            | "pending_approval"
            | "approved"
            | "published"
            | "retracted",
          publication_version: submission?.publication_version ?? 0,
          published_at: submission?.published_at ?? null,
          submitted_at: submission?.submitted_at ?? null,
          return_reason: submission?.return_reason ?? null,
        };
      })
      .sort((a, b) => a.class_name.localeCompare(b.class_name)),
  };
}

export type DevelopmentalPublicationVersion = {
  publication_version: number;
  status: "active" | "superseded" | "retracted";
  template_name: string;
  template_version: number | null;
  issued_at: string | null;
  issued_by_name: string | null;
  correction_reason: string | null;
  superseded_at: string | null;
  retracted_at: string | null;
  retraction_reason: string | null;
  retracted_by_name: string | null;
  /** A frozen card from this version, for the admin preview. */
  preview_card_id: string;
  students: number;
};

/**
 * Every issued version of a class's card for one term, newest first.
 *
 * Nothing is reconstructed: each row is the snapshot exactly as it was issued.
 * Superseded and retracted versions stay here for administrators.
 */
export async function listDevelopmentalPublicationHistory(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
): Promise<DevelopmentalPublicationVersion[]> {
  const { data } = await db
    .from("developmental_published_cards")
    .select(
      "id, publication_version, status, template_name, template_version, published_at, issued_by, correction_reason, superseded_at, retracted_at, retraction_reason, retracted_by",
    )
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .order("publication_version", { ascending: false });

  if (!data?.length) return [];

  const userIds = [
    ...new Set(
      data
        .flatMap((row) => [row.issued_by, row.retracted_by])
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  const names = new Map<string, string>();
  if (userIds.length) {
    const { data: profiles } = await db
      .from("profiles")
      .select("id, full_name")
      .in("id", userIds);
    for (const profile of profiles ?? []) {
      names.set(profile.id as string, profile.full_name as string);
    }
  }

  const byVersion = new Map<number, DevelopmentalPublicationVersion>();
  for (const row of data) {
    const version = Number(row.publication_version);
    const existing = byVersion.get(version);
    if (!existing) {
      byVersion.set(version, {
        publication_version: version,
        status: row.status as "active" | "superseded" | "retracted",
        template_name: row.template_name as string,
        template_version:
          row.template_version == null ? null : Number(row.template_version),
        issued_at: (row.published_at as string | null) ?? null,
        issued_by_name: row.issued_by ? names.get(row.issued_by as string) ?? null : null,
        correction_reason: (row.correction_reason as string | null) ?? null,
        superseded_at: (row.superseded_at as string | null) ?? null,
        retracted_at: (row.retracted_at as string | null) ?? null,
        retraction_reason: (row.retraction_reason as string | null) ?? null,
        retracted_by_name: row.retracted_by
          ? names.get(row.retracted_by as string) ?? null
          : null,
        preview_card_id: row.id as string,
        students: 1,
      });
    } else {
      existing.students += 1;
    }
  }

  return [...byVersion.values()].sort(
    (a, b) => b.publication_version - a.publication_version,
  );
}

export type DevelopmentalPublicationCard = {
  id: string;
  class_id: string;
  student_id: string;
  template_name: string;
  template_version: number | null;
  theme: DevelopmentalCardTheme;
  publication_version: number;
  status: "active" | "superseded" | "retracted";
  ratings: string[];
  rows: CardRow[];
  attendance: {
    daysOpened: number | null;
    daysPresent: number | null;
    daysAbsent: number | null;
  } | null;
  teacher_remark: string | null;
  principal_remark: string | null;
  vacation: string | null;
  resumption: string | null;
  published_at: string;
  correction_reason: string | null;
  retraction_reason: string | null;
};

/** One frozen card by id, for an administrator viewing an old version. */
export async function loadDevelopmentalPublicationCard(
  db: SupabaseClient,
  schoolId: string,
  id: string,
): Promise<DevelopmentalPublicationCard | null> {
  const { data } = await db
    .from("developmental_published_cards")
    .select(
      "id, class_id, student_id, template_name, template_version, theme, publication_version, status, ratings, rows, attendance, teacher_remark, principal_remark, vacation, resumption, published_at, correction_reason, retraction_reason",
    )
    .eq("id", id)
    .eq("school_id", schoolId)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id as string,
    class_id: data.class_id as string,
    student_id: data.student_id as string,
    template_name: data.template_name as string,
    template_version:
      data.template_version == null ? null : Number(data.template_version),
    theme: normalizeDevelopmentalTheme(data.theme),
    publication_version: Number(data.publication_version),
    status: data.status as "active" | "superseded" | "retracted",
    ratings: Array.isArray(data.ratings) ? (data.ratings as string[]) : [],
    rows: Array.isArray(data.rows) ? (data.rows as CardRow[]) : [],
    attendance:
      (data.attendance as {
        daysOpened: number | null;
        daysPresent: number | null;
        daysAbsent: number | null;
      } | null) ?? null,
    teacher_remark: (data.teacher_remark as string | null) ?? null,
    principal_remark: (data.principal_remark as string | null) ?? null,
    vacation: (data.vacation as string | null) ?? null,
    resumption: (data.resumption as string | null) ?? null,
    published_at: data.published_at as string,
    correction_reason: (data.correction_reason as string | null) ?? null,
    retraction_reason: (data.retraction_reason as string | null) ?? null,
  };
}

/** A student's frozen developmental card, or null if the class is not published. */
export async function loadPublishedDevelopmentalCard(
  db: SupabaseClient,
  studentId: string,
  termId: string,
): Promise<{
  class_id: string;
  template_name: string;
  template_version: number | null;
  theme: DevelopmentalCardTheme;
  ratings: string[];
  rows: CardRow[];
  attendance: {
    daysOpened: number | null;
    daysPresent: number | null;
    daysAbsent: number | null;
  } | null;
  teacher_remark: string | null;
  principal_remark: string | null;
  vacation: string | null;
  resumption: string | null;
  published_at: string;
} | null> {
  const { data } = await db
    .from("developmental_published_cards")
    .select(
      "class_id, template_name, template_version, theme, ratings, rows, attendance, teacher_remark, principal_remark, vacation, resumption, published_at",
    )
    .eq("student_id", studentId)
    .eq("term_id", termId)
    .eq("status", "active")
    .order("publication_version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;

  return {
    class_id: data.class_id as string,
    template_name: data.template_name as string,
    template_version: (data.template_version as number | null) ?? null,
    theme: normalizeDevelopmentalTheme(data.theme),
    ratings: Array.isArray(data.ratings) ? (data.ratings as string[]) : [],
    rows: Array.isArray(data.rows) ? (data.rows as CardRow[]) : [],
    attendance:
      (data.attendance as {
        daysOpened: number | null;
        daysPresent: number | null;
        daysAbsent: number | null;
      } | null) ?? null,
    teacher_remark: (data.teacher_remark as string | null) ?? null,
    principal_remark: (data.principal_remark as string | null) ?? null,
    vacation: (data.vacation as string | null) ?? null,
    resumption: (data.resumption as string | null) ?? null,
    published_at: data.published_at as string,
  };
}

/** Term ids for which this student has a published developmental card. */
export async function listPublishedDevelopmentalTermIds(
  db: SupabaseClient,
  studentId: string,
): Promise<Set<string>> {
  const { data } = await db
    .from("developmental_published_cards")
    .select("term_id")
    .eq("student_id", studentId)
    .eq("status", "active");
  return new Set((data ?? []).map((row) => row.term_id as string));
}
