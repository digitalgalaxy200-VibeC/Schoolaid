-- ============================================================================
-- 093 — Early Years default assessment (5 categories, 17 indicators)
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   The platform's "Early Years" starter carried only rating columns. A school
--   had to adopt it and then write every category and statement before a teacher
--   could tick anything. This migration gives the starter its default content so
--   an Early Years class works immediately.
--
-- WHAT IT DOES
--   * Allows platform-owned categories and statements (school_id NULL).
--   * Lets schools READ that platform content under RLS.
--   * Raises the one-page statement cap from 12 to 20 (the default has 17).
--   * Renames the starter and seeds its 5 categories and 17 indicators.
--   * Adds `source_platform_id` so a school's customization can be traced back to
--     the starter and reused instead of copied twice.
--
-- WHAT IT DOES NOT DO
--   * It does not touch any school-owned template.
--   * It does not assign anything to a class. A school still chooses which
--     classes are Early Years.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Platform-owned content + the source link
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_categories
  ALTER COLUMN school_id DROP NOT NULL;

ALTER TABLE public.developmental_statements
  ALTER COLUMN school_id DROP NOT NULL;

ALTER TABLE public.developmental_templates
  ADD COLUMN IF NOT EXISTS source_platform_id UUID
  REFERENCES public.developmental_templates(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- 2. RLS — schools may read the platform's default content
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "schools read platform developmental categories" ON public.developmental_categories;
CREATE POLICY "schools read platform developmental categories" ON public.developmental_categories
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.developmental_templates t
       WHERE t.id = public.developmental_categories.template_id
         AND t.is_platform = TRUE
    )
  );

DROP POLICY IF EXISTS "schools read platform developmental statements" ON public.developmental_statements;
CREATE POLICY "schools read platform developmental statements" ON public.developmental_statements
  FOR SELECT USING (
    EXISTS (
      SELECT 1
        FROM public.developmental_categories c
        JOIN public.developmental_templates t ON t.id = c.template_id
       WHERE c.id = public.developmental_statements.category_id
         AND t.is_platform = TRUE
    )
  );

-- ----------------------------------------------------------------------------
-- 3. The one-page cap: 12 -> 20
--    The default has 17 indicators across 5 headings, which still fits one A4
--    page with the compact table. The trigger is the limit of record.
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

  IF existing >= 20 THEN
    RAISE EXCEPTION
      'A developmental card holds at most 20 statements (one A4 page). Deactivate one before adding another.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Name the starter the way the school will see it
-- ----------------------------------------------------------------------------
UPDATE public.developmental_templates
   SET name = 'Early Years Developmental Assessment',
       description = 'Default developmental assessment for Early Years classes. Schools can customize their own copy.',
       updated_at = NOW()
 WHERE is_platform = TRUE;

-- ----------------------------------------------------------------------------
-- 5. Seed the default content (idempotent)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tpl UUID;
BEGIN
  SELECT id INTO tpl
    FROM public.developmental_templates
   WHERE is_platform = TRUE
   ORDER BY created_at
   LIMIT 1;

  IF tpl IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.developmental_categories WHERE template_id = tpl) THEN
    INSERT INTO public.developmental_categories (school_id, template_id, name, display_order, is_active)
    VALUES
      (NULL, tpl, 'Mathematical Skills', 0, TRUE),
      (NULL, tpl, 'English Language and Communication', 1, TRUE),
      (NULL, tpl, 'Social and Emotional Development', 2, TRUE),
      (NULL, tpl, 'Creative Arts and Expression', 3, TRUE),
      (NULL, tpl, 'Physical and Health Education', 4, TRUE);
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.developmental_statements s
      JOIN public.developmental_categories c ON c.id = s.category_id
     WHERE c.template_id = tpl
  ) THEN
    INSERT INTO public.developmental_statements (school_id, category_id, text, display_order, is_active)
    SELECT NULL, c.id, v.text, v.ord, TRUE
      FROM (VALUES
        ('Mathematical Skills', 'The child is able to identify number symbols.', 0),
        ('Mathematical Skills', 'The child is able to count up to five.', 1),
        ('Mathematical Skills', 'The child is able to identify objects and colors.', 2),

        ('English Language and Communication', 'The child is able to communicate with others.', 0),
        ('English Language and Communication', 'The child is able to recite rhymes.', 1),
        ('English Language and Communication', 'The child is able to sing songs.', 2),
        ('English Language and Communication', 'The child is able to scribble, form patterns, and trace letters of the alphabet.', 3),
        ('English Language and Communication', 'The child is able to identify the letters of the alphabet.', 4),

        ('Social and Emotional Development', 'The child is able to adjust to the social habits of the society.', 0),
        ('Social and Emotional Development', 'The child is able to obey simple instructions.', 1),
        ('Social and Emotional Development', 'The child is able to interact with others.', 2),
        ('Social and Emotional Development', 'The child is able to play with others in a group.', 3),
        ('Social and Emotional Development', 'The child is able to exchange playing materials with others.', 4),

        ('Creative Arts and Expression', 'The child is able to paint, slash, color.', 0),
        ('Creative Arts and Expression', 'The child is able to dance to a variety of music.', 1),

        ('Physical and Health Education', 'The child is able to take part in some physical activities.', 0),
        ('Physical and Health Education', 'The child is able to take part in games.', 1)
      ) AS v(cat, text, ord)
      JOIN public.developmental_categories c
        ON c.name = v.cat
       AND c.template_id = tpl;
  END IF;
END $$;

-- ============================================================================
