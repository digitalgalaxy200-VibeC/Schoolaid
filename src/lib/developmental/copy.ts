import type { SupabaseClient } from "@supabase/supabase-js";

type Saved = { ok: true } | { ok: false; error: string };

/**
 * Copies a template's content (rating columns, categories, statements) into a
 * template the school already owns.
 *
 * Shared by "Use the default" and "Duplicate" so both copy exactly the same
 * things. Inserted one category at a time because the new category ids must be
 * known before its statements can point at them, and `display_order` is not
 * guaranteed unique, so it cannot be used to pair old rows with new ones.
 *
 * Never touches the source template.
 */
export async function copyTemplateContent(
  db: SupabaseClient,
  schoolId: string,
  sourceTemplateId: string,
  targetTemplateId: string,
): Promise<Saved> {
  const { data: options } = await db
    .from("developmental_rating_options")
    .select("label, display_order, is_active")
    .eq("template_id", sourceTemplateId)
    .order("display_order");

  if (options?.length) {
    const { error } = await db.from("developmental_rating_options").insert(
      options.map((option, index) => ({
        school_id: schoolId,
        template_id: targetTemplateId,
        label: option.label as string,
        display_order: Number(option.display_order ?? index),
        is_active: option.is_active !== false,
      })),
    );
    if (error) return { ok: false, error: error.message };
  }

  const { data: categories } = await db
    .from("developmental_categories")
    .select("id, name, description, display_order, is_active")
    .eq("template_id", sourceTemplateId)
    .order("display_order");

  for (const [index, category] of (categories ?? []).entries()) {
    const { data: created, error } = await db
      .from("developmental_categories")
      .insert({
        school_id: schoolId,
        template_id: targetTemplateId,
        name: category.name as string,
        description: (category.description as string | null) ?? null,
        display_order: Number(category.display_order ?? index),
        is_active: category.is_active !== false,
      })
      .select("id")
      .single();
    if (error || !created) {
      return { ok: false, error: error?.message ?? "Could not copy a category." };
    }

    const { data: statements } = await db
      .from("developmental_statements")
      .select("text, display_order, is_active")
      .eq("category_id", category.id)
      .order("display_order");

    if (statements?.length) {
      const { error: statementError } = await db.from("developmental_statements").insert(
        statements.map((statement, statementIndex) => ({
          school_id: schoolId,
          category_id: created.id as string,
          text: statement.text as string,
          display_order: Number(statement.display_order ?? statementIndex),
          is_active: statement.is_active !== false,
        })),
      );
      if (statementError) return { ok: false, error: statementError.message };
    }
  }

  return { ok: true };
}
