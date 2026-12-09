-- ============================================================================
-- 088 — Developmental assessment report card
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHAT THIS ADDS
--   A second report card format for classes that do not use subjects and scores.
--   A teacher ticks one rating per statement; the card prints a table of
--   categories, statements and four rating columns instead of marks.
--
--   The academic card is NOT touched: no existing table is altered, no report
--   already published is rewritten, and a class with no developmental template
--   assigned keeps printing exactly what it prints today.
--
-- WHY NEW TABLES, NOT COLUMNS ON THE EXISTING DESIGN LIBRARY
--   `report_card_templates` (072) is a PLATFORM library: super-admin designs,
--   assigned by grade level. This feature is the opposite — each school owns its
--   templates, and assignment is per class. Sharing one table would mean one set
--   of policies serving two different ownership models, and the dormant library
--   (0 assignments in production) is not a foundation to build on.
--
-- THE 12-ROW RULE
--   A developmental card is one A4 page, always. The card shows at most 12
--   statements, so the question "what happens on page 2" never arises. The cap is
--   enforced here by a trigger as well as in the API and the editor, because a
--   limit that only the UI knows about is a limit that will be bypassed.
--
-- TENANCY
--   Every table carries `school_id`, every policy is scoped to the caller's own
--   school, and the API routes re-check ownership server-side. A school can never
--   read, assign or edit another school's template or another school's ratings.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Templates (owned by ONE school)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_templates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_developmental_templates_school
  ON public.developmental_templates (school_id, is_active);

-- ----------------------------------------------------------------------------
-- 2. Categories — the section headings on the card
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_categories (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  template_id   UUID NOT NULL REFERENCES public.developmental_templates(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  description   TEXT,
  display_order INT NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_developmental_categories_template
  ON public.developmental_categories (template_id, display_order);

-- ----------------------------------------------------------------------------
-- 3. Statements — the ticks a teacher makes
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_statements (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  category_id   UUID NOT NULL REFERENCES public.developmental_categories(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  display_order INT NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_developmental_statements_category
  ON public.developmental_statements (category_id, display_order);

-- ----------------------------------------------------------------------------
-- 4. Rating options — Always / Sometimes / Never / Not Observed by default,
--    relabelled per template. Stored as ROWS so renaming one is a label edit,
--    never a data migration.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_rating_options (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id     UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  template_id   UUID NOT NULL REFERENCES public.developmental_templates(id) ON DELETE CASCADE,
  label         TEXT NOT NULL,
  display_order INT NOT NULL DEFAULT 0,
  -- Removed options are deactivated, never deleted: a rating already recorded
  -- points at this row, and deleting it would take the child's answer with it.
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_developmental_rating_options_template
  ON public.developmental_rating_options (template_id, display_order);

-- ----------------------------------------------------------------------------
-- 5. Assignment — one active template per CLASS
--    `session_id` is optional: null means "this class, every reporting period".
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.class_report_card_templates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_id     UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  template_id  UUID NOT NULL REFERENCES public.developmental_templates(id) ON DELETE CASCADE,
  session_id   UUID REFERENCES public.academic_sessions(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  UNIQUE (school_id, class_id, session_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_class_report_card_templates_class
  ON public.class_report_card_templates (school_id, class_id)
  WHERE session_id IS NULL;

-- ----------------------------------------------------------------------------
-- 6. The ratings themselves — one per statement, per student, per term
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_ratings (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  student_id       UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  term_id          UUID NOT NULL REFERENCES public.academic_terms(id) ON DELETE CASCADE,
  statement_id     UUID NOT NULL REFERENCES public.developmental_statements(id) ON DELETE CASCADE,
  rating_option_id UUID NOT NULL REFERENCES public.developmental_rating_options(id) ON DELETE RESTRICT,
  created_by       UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Single selection: one rating per statement per student per term. This
  -- constraint IS the "only one box can be ticked" rule.
  UNIQUE (student_id, term_id, statement_id)
);

CREATE INDEX IF NOT EXISTS idx_developmental_ratings_student_term
  ON public.developmental_ratings (student_id, term_id);

-- ----------------------------------------------------------------------------
-- 7. The 12-row rule, enforced in the database
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_developmental_statement_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  existing INT;
BEGIN
  SELECT count(*)
    INTO existing
    FROM public.developmental_statements s
    JOIN public.developmental_categories c ON c.id = s.category_id
   WHERE c.template_id = (
     SELECT template_id FROM public.developmental_categories WHERE id = NEW.category_id
   )
     AND s.id <> COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
     AND s.is_active;

  IF existing >= 12 THEN
    RAISE EXCEPTION
      'A developmental card holds at most 12 statements (one A4 page). Deactivate one before adding another.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_developmental_statement_limit ON public.developmental_statements;
CREATE TRIGGER trg_developmental_statement_limit
  BEFORE INSERT OR UPDATE OF is_active ON public.developmental_statements
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_developmental_statement_limit();

-- ----------------------------------------------------------------------------
-- 8. RLS — every policy scoped to the caller's own school
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_templates        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.developmental_categories       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.developmental_statements       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.developmental_rating_options   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_report_card_templates    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.developmental_ratings          ENABLE ROW LEVEL SECURITY;

-- Staff of the owning school may read; only the school admin may write.
DROP POLICY IF EXISTS "school reads own developmental templates" ON public.developmental_templates;
CREATE POLICY "school reads own developmental templates" ON public.developmental_templates
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.developmental_templates.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes developmental templates" ON public.developmental_templates;
CREATE POLICY "school admin writes developmental templates" ON public.developmental_templates
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_templates.school_id
    )
  );

DROP POLICY IF EXISTS "school reads own developmental categories" ON public.developmental_categories;
CREATE POLICY "school reads own developmental categories" ON public.developmental_categories
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.developmental_categories.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes developmental categories" ON public.developmental_categories;
CREATE POLICY "school admin writes developmental categories" ON public.developmental_categories
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_categories.school_id
    )
  );

DROP POLICY IF EXISTS "school reads own developmental statements" ON public.developmental_statements;
CREATE POLICY "school reads own developmental statements" ON public.developmental_statements
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.developmental_statements.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes developmental statements" ON public.developmental_statements;
CREATE POLICY "school admin writes developmental statements" ON public.developmental_statements
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_statements.school_id
    )
  );

DROP POLICY IF EXISTS "school reads own rating options" ON public.developmental_rating_options;
CREATE POLICY "school reads own rating options" ON public.developmental_rating_options
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.developmental_rating_options.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes rating options" ON public.developmental_rating_options;
CREATE POLICY "school admin writes rating options" ON public.developmental_rating_options
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_rating_options.school_id
    )
  );

DROP POLICY IF EXISTS "school reads own class assignments" ON public.class_report_card_templates;
CREATE POLICY "school reads own class assignments" ON public.class_report_card_templates
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.class_report_card_templates.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes class assignments" ON public.class_report_card_templates;
CREATE POLICY "school admin writes class assignments" ON public.class_report_card_templates
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.class_report_card_templates.school_id
    )
  );

DROP POLICY IF EXISTS "school reads own developmental ratings" ON public.developmental_ratings;
CREATE POLICY "school reads own developmental ratings" ON public.developmental_ratings
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid() AND p.school_id = public.developmental_ratings.school_id
    )
  );

-- Teachers write ratings too; the API still checks the class assignment.
DROP POLICY IF EXISTS "school staff writes developmental ratings" ON public.developmental_ratings;
CREATE POLICY "school staff writes developmental ratings" ON public.developmental_ratings
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role IN ('school_admin', 'teacher')
         AND p.school_id = public.developmental_ratings.school_id
    )
  );

-- ----------------------------------------------------------------------------
-- 9. What this deliberately does NOT do
-- ----------------------------------------------------------------------------
--   * No academic card is altered. `ReportCardUI` and the 48 published
--     submissions in production are untouched.
--   * No ratings are seeded. A school starts with an empty list.
--   * No snapshot column yet: publishing a developmental report freezes its
--     values in the existing report-card snapshot, added when that wiring lands.
-- ============================================================================
