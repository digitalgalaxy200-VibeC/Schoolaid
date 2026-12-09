import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Category,
  DevelopmentalTemplate,
  RatingOption,
  RatingValue,
  Statement,
} from "./types";
import { DEFAULT_RATING_LABELS } from "./types";
import type { TemplateInput } from "./validate";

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
  const { data } = await db
    .from("class_report_card_templates")
    .select("template_id, session_id")
    .eq("school_id", schoolId)
    .eq("class_id", classId)
    .is("session_id", null)
    .maybeSingle();
  return (data?.template_id as string | null) ?? null;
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
  const { data: templates } = await db
    .from("developmental_templates")
    .select("id, name, description, is_active")
    .eq("is_platform", true)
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
