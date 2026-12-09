import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CardRow,
  Category,
  DevelopmentalTemplate,
  RatingOption,
  RatingValue,
  Statement,
} from "./types";
import { DEFAULT_RATING_LABELS, buildCardRows, visibleCategories } from "./types";
import type { TemplateInput } from "./validate";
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
  school_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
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
    category_count: number;
    statement_count: number;
  }>
> {
  const { data: templates } = await db
    .from("developmental_templates")
    .select("id, name, description, is_active, created_at")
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

  return templates.map((t) => ({
    id: t.id as string,
    name: t.name as string,
    description: (t.description as string | null) ?? null,
    is_active: Boolean(t.is_active),
    category_count: (categories ?? []).filter((c) => c.template_id === t.id).length,
    statement_count: statementCount.get(t.id as string) ?? 0,
  }));
}

export async function loadTemplate(
  db: SupabaseClient,
  schoolId: string,
  templateId: string,
): Promise<DevelopmentalTemplate | null> {
  const { data: template } = await db
    .from("developmental_templates")
    .select("id, school_id, name, description, is_active")
    .eq("id", templateId)
    .eq("school_id", schoolId)
    .maybeSingle<TemplateRow>();

  if (!template) return null;

  const [{ data: categories }, { data: ratings }] = await Promise.all([
    db
      .from("developmental_categories")
      .select("id, name, description, display_order, is_active")
      .eq("school_id", schoolId)
      .eq("template_id", templateId)
      .order("display_order"),
    db
      .from("developmental_rating_options")
      .select("id, label, display_order, is_active")
      .eq("school_id", schoolId)
      .eq("template_id", templateId)
      .order("display_order"),
  ]);

  const categoryIds = (categories ?? []).map((c) => c.id as string);
  const { data: statements } = categoryIds.length
    ? await db
        .from("developmental_statements")
        .select("id, category_id, text, display_order, is_active")
        .eq("school_id", schoolId)
        .in("category_id", categoryIds)
        .order("display_order")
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
    school_id: template.school_id,
    name: template.name,
    description: template.description,
    is_active: template.is_active,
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
      .select("id")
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
  const [{ data: assignment }, { data: statements }] = await Promise.all([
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
  ]);

  if (assignment?.length) {
    return {
      ok: false,
      error: "This template is assigned to a class. Remove the assignment before deleting it.",
    };
  }
  if (statements?.length) {
    return {
      ok: false,
      error: "This template has been used. Deactivate it instead — deleting would take recorded ratings with it.",
    };
  }

  const { error } = await db
    .from("developmental_templates")
    .delete()
    .eq("id", templateId)
    .eq("school_id", schoolId);
  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { id: templateId } };
}

/** The template assigned to a class, or null (null = the academic card). */
export async function templateIdForClass(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
): Promise<string | null> {
  const policy = await resolveReportCardPolicy(db, { schoolId, classId });
  return policy.format === "developmental" ? policy.developmentalTemplateId : null;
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
    .select("id, name, description, is_active")
    .eq("is_platform", true)
    .is("deleted_at", null)
    .order("name");

  if (!templates?.length) return [];

  const { data: options } = await db
    .from("developmental_rating_options")
    .select("template_id, label, display_order")
    .in("template_id", templates.map((t) => t.id as string))
    .eq("is_active", true)
    .order("display_order");

  return templates.map((t) => ({
    id: t.id as string,
    name: t.name as string,
    description: (t.description as string | null) ?? null,
    is_active: Boolean(t.is_active),
    ratings: (options ?? [])
      .filter((o) => o.template_id === t.id)
      .map((o) => o.label as string),
  }));
}

/**
 * Copies a platform design into a school, so the school can edit it without
 * touching the shelf every other school reads from.
 */
export async function adoptPlatformTemplate(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  platformTemplateId: string,
): Promise<Saved<{ id: string }>> {
  const { data: source } = await db
    .from("developmental_templates")
    .select("id, name, description")
    .eq("id", platformTemplateId)
    .eq("is_platform", true)
    .is("deleted_at", null)
    .maybeSingle();

  if (!source) return { ok: false, error: "That design is not in the library." };

  const { data: options } = await db
    .from("developmental_rating_options")
    .select("label, display_order")
    .eq("template_id", platformTemplateId)
    .eq("is_active", true)
    .order("display_order");

  const { data: created, error } = await db
    .from("developmental_templates")
    .insert({
      school_id: schoolId,
      name: source.name as string,
      description: (source.description as string | null) ?? null,
      is_active: true,
      is_platform: false,
      created_by: actorId,
    })
    .select("id")
    .single();

  if (error || !created) {
    return { ok: false, error: error?.message ?? "Could not add that design." };
  }

  const rows = (options ?? []).map((o, index) => ({
    school_id: schoolId,
    template_id: created.id as string,
    label: o.label as string,
    display_order: Number(o.display_order ?? index),
  }));
  if (rows.length) {
    const { error: optionError } = await db
      .from("developmental_rating_options")
      .insert(rows);
    if (optionError) return { ok: false, error: optionError.message };
  }

  return { ok: true, value: { id: created.id as string } };
}

/**
 * Adds a design to the platform shelf. Like the seeded "Early Years" starter, it
 * carries a name and rating columns only — never categories or statements, which
 * belong to whichever school adopts it.
 */
export async function createPlatformTemplate(
  db: SupabaseClient,
  actorId: string | null,
  input: { name: string; description?: string | null; ratings?: string[] },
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
  input: { name: string; description?: string | null; ratings?: string[] },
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
): Promise<Array<{ id: string }>> {
  const { data } = await db
    .from("students")
    .select("id, profiles!inner(is_active)")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("profiles.is_active", true);
  return (data ?? []).map((s) => ({ id: s.id as string }));
}

/** The term's vacation and resumption dates, from the class's fee section. */
async function resolveTermDates(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
): Promise<{ vacation: string | null; resumption: string | null }> {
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
    vacation: formatDate(section?.vacation_date),
    resumption: formatDate(section?.resumption_date),
  };
}

/**
 * Publishes one class's developmental card for one term.
 *
 * The card is frozen here: each student gets their own row with the statement
 * text, the ticked column and the attendance as they are today. Editing the
 * template afterwards changes future cards, never an issued one.
 */
export async function publishDevelopmental(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
  actorId: string | null,
): Promise<Saved<{ students: number }>> {
  const templateId = await templateIdForClass(db, schoolId, classId);
  if (!templateId) {
    return { ok: false, error: "This class does not use a developmental report card." };
  }

  const template = await loadTemplate(db, schoolId, templateId);
  if (!template) {
    return { ok: false, error: "The template assigned to this class no longer exists." };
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

  const now = new Date().toISOString();
  const { data: submission, error: submissionError } = await db
    .from("developmental_submissions")
    .upsert(
      {
        school_id: schoolId,
        class_id: classId,
        term_id: termId,
        template_id: templateId,
        status: "published",
        published_by: actorId,
        published_at: now,
        updated_at: now,
      },
      { onConflict: "school_id,class_id,term_id" },
    )
    .select("id")
    .single();

  if (submissionError || !submission) {
    return { ok: false, error: submissionError?.message ?? "Could not publish this class." };
  }

  // Replace any previous issue for these students so the unique (student, term)
  // constraint holds when a class is published twice in one term.
  await db
    .from("developmental_published_cards")
    .delete()
    .eq("school_id", schoolId)
    .eq("term_id", termId)
    .in("student_id", studentIds);

  const cards = students.map((student) => ({
    school_id: schoolId,
    submission_id: submission.id as string,
    student_id: student.id,
    term_id: termId,
    class_id: classId,
    template_name: template.name,
    ratings: ratings.map((r) => r.label),
    rows: buildCardRows(template.categories, ratings, valuesByStudent.get(student.id) ?? {}),
    attendance: attendanceByStudent.get(student.id) ?? null,
    teacher_remark: teacherByStudent.get(student.id) ?? null,
    principal_remark: adminByStudent.get(student.id) ?? null,
    vacation: dates.vacation,
    resumption: dates.resumption,
    published_at: now,
  }));

  const { error: cardError } = await db.from("developmental_published_cards").insert(cards);
  if (cardError) return { ok: false, error: cardError.message };

  return { ok: true, value: { students: cards.length } };
}

/** Withdraws a class's developmental card from students. */
export async function unpublishDevelopmental(
  db: SupabaseClient,
  schoolId: string,
  classId: string,
  termId: string,
): Promise<Saved<{ unpublished: boolean }>> {
  const { data: submission } = await db
    .from("developmental_submissions")
    .select("id")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle();

  if (!submission) return { ok: true, value: { unpublished: false } };

  await db
    .from("developmental_published_cards")
    .delete()
    .eq("submission_id", submission.id as string);

  const { error } = await db
    .from("developmental_submissions")
    .update({
      status: "draft",
      published_by: null,
      published_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", submission.id as string);

  if (error) return { ok: false, error: error.message };
  return { ok: true, value: { unpublished: true } };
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
    status: "draft" | "published";
    published_at: string | null;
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

  const submissionsByClass = new Map<string, { status: string; published_at: string | null }>();
  if (term?.id) {
    const { data: submissions } = await db
      .from("developmental_submissions")
      .select("class_id, status, published_at")
      .eq("school_id", schoolId)
      .eq("term_id", term.id);
    for (const submission of submissions ?? []) {
      submissionsByClass.set(submission.class_id as string, {
        status: submission.status as string,
        published_at: (submission.published_at as string | null) ?? null,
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
          status: (submission?.status === "published" ? "published" : "draft") as
            | "draft"
            | "published",
          published_at: submission?.published_at ?? null,
        };
      })
      .sort((a, b) => a.class_name.localeCompare(b.class_name)),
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
      "class_id, template_name, ratings, rows, attendance, teacher_remark, principal_remark, vacation, resumption, published_at",
    )
    .eq("student_id", studentId)
    .eq("term_id", termId)
    .maybeSingle();

  if (!data) return null;

  return {
    class_id: data.class_id as string,
    template_name: data.template_name as string,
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
    .eq("student_id", studentId);
  return new Set((data ?? []).map((row) => row.term_id as string));
}
