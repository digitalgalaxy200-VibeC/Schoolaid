-- ============================================================================
-- 090 — Publishing a developmental report card to students
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   A developmental card is written by the class teacher, but a child must not
--   see it until the school publishes it. The academic card already has this
--   gate (`report_card_submissions` + `term_results.published`); the developmental
--   card has nothing analogous, so today a rating exists but no student can ever
--   receive a card.
--
-- WHAT THIS ADDS
--   `developmental_submissions` — one per class + term, the publish switch.
--   `developmental_published_cards` — one frozen card per student + term,
--   written at publish time. The card is a SNAPSHOT: renaming a statement or
--   relabelling a rating after publication must not rewrite a card a parent has
--   already downloaded. This mirrors what `configuration_snapshot` does for the
--   academic card.
--
-- WHAT IT DOES NOT TOUCH
--   No academic table is altered. A class without a developmental template is
--   unaffected, and a developmental class simply cannot publish academic results.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. The publish record — one per class + term
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_submissions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_id     UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  term_id      UUID NOT NULL REFERENCES public.academic_terms(id) ON DELETE CASCADE,
  template_id  UUID REFERENCES public.developmental_templates(id) ON DELETE SET NULL,
  -- 'draft' = teacher may still tick; 'published' = students may download.
  status       TEXT NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft', 'published')),
  published_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (school_id, class_id, term_id)
);

CREATE INDEX IF NOT EXISTS idx_developmental_submissions_term
  ON public.developmental_submissions (term_id, status);

-- ----------------------------------------------------------------------------
-- 2. The frozen cards — one per student + term
--    `rows` is the exact table the card prints (headings, statement text and
--    the ticked column), so a later template edit cannot change it.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.developmental_published_cards (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  submission_id    UUID NOT NULL REFERENCES public.developmental_submissions(id) ON DELETE CASCADE,
  student_id       UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  term_id          UUID NOT NULL REFERENCES public.academic_terms(id) ON DELETE CASCADE,
  class_id         UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  template_name    TEXT NOT NULL,
  ratings          JSONB NOT NULL DEFAULT '[]'::JSONB,
  rows             JSONB NOT NULL DEFAULT '[]'::JSONB,
  attendance       JSONB,
  teacher_remark   TEXT,
  principal_remark TEXT,
  vacation         TEXT,
  resumption       TEXT,
  published_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, term_id)
);

CREATE INDEX IF NOT EXISTS idx_developmental_published_cards_submission
  ON public.developmental_published_cards (submission_id);

CREATE INDEX IF NOT EXISTS idx_developmental_published_cards_student
  ON public.developmental_published_cards (student_id, term_id);

-- ----------------------------------------------------------------------------
-- 3. RLS — school staff read, school admin writes, a student reads their own
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_submissions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.developmental_published_cards   ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "school reads developmental submissions" ON public.developmental_submissions;
CREATE POLICY "school reads developmental submissions" ON public.developmental_submissions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.school_id = public.developmental_submissions.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes developmental submissions" ON public.developmental_submissions;
CREATE POLICY "school admin writes developmental submissions" ON public.developmental_submissions
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_submissions.school_id
    )
  );

DROP POLICY IF EXISTS "school reads published developmental cards" ON public.developmental_published_cards;
CREATE POLICY "school reads published developmental cards" ON public.developmental_published_cards
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.school_id = public.developmental_published_cards.school_id
    )
  );

DROP POLICY IF EXISTS "school admin writes published developmental cards" ON public.developmental_published_cards;
CREATE POLICY "school admin writes published developmental cards" ON public.developmental_published_cards
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
       WHERE p.id = auth.uid()
         AND p.role = 'school_admin'
         AND p.school_id = public.developmental_published_cards.school_id
    )
  );

DROP POLICY IF EXISTS "student reads own developmental card" ON public.developmental_published_cards;
CREATE POLICY "student reads own developmental card" ON public.developmental_published_cards
  FOR SELECT USING (
    EXISTS (
      SELECT 1
        FROM public.students s
        JOIN public.profiles p ON p.id = s.profile_id
       WHERE s.id = public.developmental_published_cards.student_id
         AND p.id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. What this deliberately does NOT do
-- ----------------------------------------------------------------------------
--   * It does not publish anything. A school publishes deliberately, one class
--     and one term at a time.
--   * It does not copy academic results. The two report formats stay siblings.
-- ============================================================================
