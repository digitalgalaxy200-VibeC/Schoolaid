-- ============================================================================
-- 092 — Report card assignment policies (section defaults + class overrides)
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   A school could assign an academic design only per `classes.grade_level` (a
--   fixed four-value dropdown) and a developmental template only per class. There
--   was no way to say "the Early Years section uses this design, and its classes
--   inherit it". This table is that single answer.
--
-- PRECEDENCE (implemented in src/lib/report-card-policy.ts)
--   class policy -> section policy -> school policy
--   -> legacy class developmental assignment
--   -> legacy grade-level academic assignment
--   -> built-in academic card
--
-- WHY BOTH DESIGN TABLES ARE REFERENCED
--   Academic and developmental designs stay in their own tables (approved
--   decision). One policy row points at whichever applies, so the school has ONE
--   place to choose a design and neither design table is reshaped.
--
-- HISTORICAL SAFETY
--   No default rows, no existing row changed. A school with no policies keeps the
--   legacy path and renders exactly as it does today.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.report_card_policies (
  id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id                  UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  scope                      TEXT NOT NULL CHECK (scope IN ('school', 'section', 'class')),
  academic_level_id          UUID REFERENCES public.academic_levels(id) ON DELETE CASCADE,
  class_id                   UUID REFERENCES public.classes(id) ON DELETE CASCADE,
  format                     TEXT NOT NULL CHECK (format IN ('academic', 'developmental')),
  academic_template_id       UUID REFERENCES public.report_card_templates(id) ON DELETE CASCADE,
  developmental_template_id  UUID REFERENCES public.developmental_templates(id) ON DELETE CASCADE,
  is_active                  BOOLEAN NOT NULL DEFAULT TRUE,
  created_by                 UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT report_card_policies_scope_target CHECK (
    (scope = 'school'  AND academic_level_id IS NULL AND class_id IS NULL) OR
    (scope = 'section' AND academic_level_id IS NOT NULL AND class_id IS NULL) OR
    (scope = 'class'   AND class_id IS NOT NULL AND academic_level_id IS NULL)
  ),

  CONSTRAINT report_card_policies_one_design CHECK (
    (format = 'academic'      AND academic_template_id IS NOT NULL AND developmental_template_id IS NULL) OR
    (format = 'developmental' AND developmental_template_id IS NOT NULL AND academic_template_id IS NULL)
  )
);

-- One policy per school, per section, per class. Partial unique indexes are used
-- because each scope fills a different pair of otherwise-null columns.
CREATE UNIQUE INDEX IF NOT EXISTS uq_report_card_policies_school
  ON public.report_card_policies (school_id)
  WHERE scope = 'school';

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_card_policies_section
  ON public.report_card_policies (school_id, academic_level_id)
  WHERE scope = 'section';

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_card_policies_class
  ON public.report_card_policies (school_id, class_id)
  WHERE scope = 'class';

CREATE INDEX IF NOT EXISTS idx_report_card_policies_school
  ON public.report_card_policies (school_id, is_active);

-- ----------------------------------------------------------------------------
-- Freeze the design on publication
--   The existing `configuration_snapshot` freezes marks-related configuration but
--   NOT the design. Without this, changing a section's design changes how an
--   already-published card looks. New publications store the resolved design here;
--   older rows keep NULL and fall back to live resolution (today's behaviour).
-- ----------------------------------------------------------------------------
ALTER TABLE public.report_card_submissions
  ADD COLUMN IF NOT EXISTS design_snapshot JSONB;

-- ----------------------------------------------------------------------------
-- RLS — a school reads its own policies; only its admin writes them
-- ----------------------------------------------------------------------------
ALTER TABLE public.report_card_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "school reads report card policies" ON public.report_card_policies;
CREATE POLICY "school reads report card policies" ON public.report_card_policies
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.school_id = public.report_card_policies.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes report card policies" ON public.report_card_policies;
CREATE POLICY "school admin writes report card policies" ON public.report_card_policies
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.report_card_policies.school_id
    )
  );

-- ============================================================================
