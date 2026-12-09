-- ============================================================================
-- 089 — Platform developmental designs (the "Early Years" starter)
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   088 made developmental templates school-owned, which is right: the categories
--   and statements are the school's own curriculum. But a school starting from an
--   empty screen has nothing to look at, and the super admin has no catalogue to
--   point at. This migration adds exactly one platform-owned starter, named the way
--   the design library names its designs.
--
-- WHAT A PLATFORM TEMPLATE IS, AND IS NOT
--   It is a shelf, not a lesson: it carries a name and the four rating columns, and
--   NO categories or statements. Those are the school's assessment content, and
--   inventing them here would put another school's curriculum in front of a child.
--   A school "adds" it and then writes its own statements.
--
--   `school_id` therefore becomes nullable: NULL means the platform owns the row.
--   The existing school-scoped policies cannot see a NULL school, so two explicit
--   policies are added — schools may READ platform templates, only a super admin
--   may write them.
--
-- IDEMPOTENT
--   The seed inserts only when no platform template exists, so re-running this
--   file cannot duplicate "Early Years".
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Platform ownership
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_templates
  ALTER COLUMN school_id DROP NOT NULL;

ALTER TABLE public.developmental_templates
  ADD COLUMN IF NOT EXISTS is_platform BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.developmental_rating_options
  ALTER COLUMN school_id DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_developmental_templates_platform
  ON public.developmental_templates (is_platform)
  WHERE is_platform;

-- ----------------------------------------------------------------------------
-- 2. Policies for platform rows
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "schools read platform developmental templates" ON public.developmental_templates;
CREATE POLICY "schools read platform developmental templates" ON public.developmental_templates
  FOR SELECT USING (is_platform = TRUE);

DROP POLICY IF EXISTS "super admin writes platform developmental templates" ON public.developmental_templates;
CREATE POLICY "super admin writes platform developmental templates" ON public.developmental_templates
  FOR ALL USING (
    is_platform = TRUE
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'super_admin')
  );

DROP POLICY IF EXISTS "schools read platform rating options" ON public.developmental_rating_options;
CREATE POLICY "schools read platform rating options" ON public.developmental_rating_options
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.developmental_templates t
       WHERE t.id = public.developmental_rating_options.template_id
         AND t.is_platform = TRUE
    )
  );

-- ----------------------------------------------------------------------------
-- 3. The one starter: "Early Years"
-- ----------------------------------------------------------------------------
INSERT INTO public.developmental_templates (school_id, name, description, is_active, is_platform)
SELECT NULL,
       'Early Years',
       'Developmental assessment for classes assessed by observation. Add the categories and statements your school uses.',
       TRUE,
       TRUE
 WHERE NOT EXISTS (SELECT 1 FROM public.developmental_templates WHERE is_platform);

INSERT INTO public.developmental_rating_options (school_id, template_id, label, display_order, is_active)
SELECT NULL, t.id, v.label, v.ord, TRUE
  FROM public.developmental_templates t
 CROSS JOIN (VALUES ('Always', 0), ('Sometimes', 1), ('Never', 2), ('Not Observed', 3)) AS v(label, ord)
 WHERE t.is_platform
   AND NOT EXISTS (
     SELECT 1 FROM public.developmental_rating_options o WHERE o.template_id = t.id
   );

-- ----------------------------------------------------------------------------
-- 4. What this does NOT do
-- ----------------------------------------------------------------------------
--   * No categories or statements are seeded. Those are the school's content.
--   * No school is assigned to the starter. A school adds it deliberately.
-- ============================================================================
