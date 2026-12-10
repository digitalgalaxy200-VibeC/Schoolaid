import type { SupabaseClient } from "@supabase/supabase-js";
import { copyTemplateContent } from "./copy";
import { normalizeDevelopmentalTheme } from "./types";

type Saved<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Adds the SchoolAid default design to a school.
 *
 * The school gets its own template, rating columns, categories and statements, so
 * it can edit them without touching the shared default. `source_platform_id` ties
 * the copy back to the starter, which lets "use the default" be called twice
 * without creating a second copy. A school that wants a SECOND independent copy
 * uses Duplicate, not this.
 *
 * Lives in its own module because `report-card-policy.ts` needs it while
 * `developmental/service.ts` needs the policy resolver; keeping it here avoids an
 * import cycle between those two.
 */
export async function adoptPlatformTemplate(
  db: SupabaseClient,
  schoolId: string,
  actorId: string | null,
  platformTemplateId: string,
): Promise<Saved<{ id: string }>> {
  const { data: source } = await db
    .from("developmental_templates")
    .select("id, name, description, theme")
    .eq("id", platformTemplateId)
    .eq("is_platform", true)
    .is("deleted_at", null)
    .maybeSingle();

  if (!source) return { ok: false, error: "That design is not in the library." };

  // A school that already customized this starter keeps using that copy.
  const { data: existingCopy } = await db
    .from("developmental_templates")
    .select("id")
    .eq("school_id", schoolId)
    .eq("source_platform_id", platformTemplateId)
    .eq("is_platform", false)
    .is("deleted_at", null)
    .maybeSingle();
  if (existingCopy?.id) return { ok: true, value: { id: existingCopy.id as string } };

  const { data: created, error } = await db
    .from("developmental_templates")
    .insert({
      school_id: schoolId,
      source_platform_id: platformTemplateId,
      name: source.name as string,
      description: (source.description as string | null) ?? null,
      is_active: true,
      is_platform: false,
      theme: normalizeDevelopmentalTheme(source.theme),
      created_by: actorId,
    })
    .select("id")
    .single();

  if (error || !created) {
    return { ok: false, error: error?.message ?? "Could not add that design." };
  }

  const copied = await copyTemplateContent(db, schoolId, platformTemplateId, created.id as string);
  if (!copied.ok) {
    // Do not leave a half-copied shell behind for the next call to find as "existing".
    await db.from("developmental_templates").delete().eq("id", created.id as string);
    return { ok: false, error: copied.error };
  }

  return { ok: true, value: { id: created.id as string } };
}
