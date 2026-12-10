-- ============================================================================
-- 097 — Developmental cards: a second, colourful design
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   The Early Years card is read by children and their families, so a second,
--   brighter design is wanted. The original card must stay exactly as it is: an
--   existing template, a card published before this change, or a school that
--   simply prefers blue all keep the classic look.
--
-- WHAT IT ADDS
--   * `theme` on `developmental_templates` ('classic' | 'colourful'), defaulting
--     to 'classic' so every existing template keeps its design.
--   * `theme` on `developmental_published_cards`, frozen at issue time, so a
--     published snapshot never changes its design when a template is edited.
--   * The 'Colourful Early Years' platform design, next to the existing
--     'Early Years Developmental Assessment'. Both remain on the shelf.
--
-- NOTHING IS DELETED AND NO EXISTING CARD IS REWRITTEN.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Theme columns
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_templates
  ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.developmental_templates'::regclass
       AND conname = 'developmental_templates_theme_check'
  ) THEN
    ALTER TABLE public.developmental_templates
      ADD CONSTRAINT developmental_templates_theme_check
      CHECK (theme IN ('classic', 'colourful'));
  END IF;
END $$;

ALTER TABLE public.developmental_published_cards
  ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'classic';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.developmental_published_cards'::regclass
       AND conname = 'developmental_published_cards_theme_check'
  ) THEN
    ALTER TABLE public.developmental_published_cards
      ADD CONSTRAINT developmental_published_cards_theme_check
      CHECK (theme IN ('classic', 'colourful'));
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. A published card's theme is frozen with the rest of the snapshot
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_developmental_card_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.school_id           IS DISTINCT FROM OLD.school_id
  OR NEW.submission_id       IS DISTINCT FROM OLD.submission_id
  OR NEW.student_id          IS DISTINCT FROM OLD.student_id
  OR NEW.term_id             IS DISTINCT FROM OLD.term_id
  OR NEW.class_id            IS DISTINCT FROM OLD.class_id
  OR NEW.template_name       IS DISTINCT FROM OLD.template_name
  OR NEW.template_version    IS DISTINCT FROM OLD.template_version
  OR NEW.theme               IS DISTINCT FROM OLD.theme
  OR NEW.publication_version IS DISTINCT FROM OLD.publication_version
  OR NEW.ratings             IS DISTINCT FROM OLD.ratings
  OR NEW.rows                IS DISTINCT FROM OLD.rows
  OR NEW.attendance          IS DISTINCT FROM OLD.attendance
  OR NEW.teacher_remark      IS DISTINCT FROM OLD.teacher_remark
  OR NEW.principal_remark    IS DISTINCT FROM OLD.principal_remark
  OR NEW.vacation            IS DISTINCT FROM OLD.vacation
  OR NEW.resumption          IS DISTINCT FROM OLD.resumption
  OR NEW.published_at        IS DISTINCT FROM OLD.published_at THEN
    RAISE EXCEPTION
      'A published developmental card is immutable. Issue a new publication instead.'
      USING ERRCODE = 'check_violation';
  END IF;

  -- Only the active version may move; superseded/retracted rows are final.
  IF OLD.status <> 'active' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION
      'Only an active publication can be superseded or retracted.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Issue publication copies the template's theme into the frozen card
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.issue_developmental_publication(
  p_school_id UUID,
  p_class_id UUID,
  p_term_id UUID,
  p_template_id UUID,
  p_template_name TEXT,
  p_template_version INT,
  p_cards JSONB,
  p_reason TEXT,
  p_actor UUID
) RETURNS INT
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_next INT;
  v_theme TEXT;
BEGIN
  SELECT COALESCE(theme, 'classic')
    INTO v_theme
    FROM public.developmental_templates
   WHERE id = p_template_id;

  INSERT INTO public.developmental_submissions (school_id, class_id, term_id)
  VALUES (p_school_id, p_class_id, p_term_id)
  ON CONFLICT (school_id, class_id, term_id) DO NOTHING;

  PERFORM 1
    FROM public.developmental_submissions
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id
   FOR UPDATE;

  SELECT COALESCE(MAX(publication_version), 0) + 1
    INTO v_next
    FROM public.developmental_published_cards
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id;

  -- Keep the old snapshot; it is history from this moment on.
  UPDATE public.developmental_published_cards
     SET status = 'superseded', superseded_at = NOW()
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id
     AND status = 'active';

  INSERT INTO public.developmental_published_cards (
    school_id, submission_id, student_id, term_id, class_id,
    template_name, template_version, theme, publication_version, status,
    supersedes_id, correction_reason, issued_by,
    ratings, rows, attendance, teacher_remark, principal_remark,
    vacation, resumption, published_at
  )
  SELECT
    p_school_id, s.id, (c->>'student_id')::UUID, p_term_id, p_class_id,
    p_template_name, p_template_version, COALESCE(v_theme, 'classic'), v_next, 'active',
    (
      SELECT previous.id
        FROM public.developmental_published_cards previous
       WHERE previous.school_id = p_school_id
         AND previous.student_id = (c->>'student_id')::UUID
         AND previous.term_id = p_term_id
         AND previous.class_id = p_class_id
       ORDER BY previous.publication_version DESC
       LIMIT 1
    ),
    NULLIF(BTRIM(COALESCE(p_reason, '')), ''), p_actor,
    COALESCE(c->'ratings', '[]'::JSONB),
    COALESCE(c->'rows', '[]'::JSONB),
    CASE WHEN c ? 'attendance' THEN c->'attendance' ELSE NULL END,
    c->>'teacher_remark',
    c->>'principal_remark',
    c->>'vacation',
    c->>'resumption',
    NOW()
  FROM jsonb_array_elements(p_cards) AS c
  JOIN public.developmental_submissions s
    ON s.school_id = p_school_id
   AND s.class_id = p_class_id
   AND s.term_id = p_term_id;

  UPDATE public.developmental_submissions
     SET status = 'published',
         template_id = p_template_id,
         template_version = p_template_version,
         publication_version = v_next,
         published_by = p_actor,
         published_at = NOW(),
         retracted_by = NULL,
         retracted_at = NULL,
         retraction_reason = NULL,
         updated_at = NOW()
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id;

  IF p_actor IS NOT NULL THEN
    INSERT INTO public.report_card_audit_logs
      (school_id, class_id, term_id, user_id, action, details)
    VALUES
      (p_school_id, p_class_id, p_term_id, p_actor,
       CASE WHEN v_next = 1 THEN 'developmental_publish' ELSE 'developmental_republish' END,
       jsonb_build_object(
         'publication_version', v_next,
         'template_version', p_template_version,
         'theme', COALESCE(v_theme, 'classic'),
         'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), '')
       ));
  END IF;

  RETURN v_next;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Add the colour design to the platform shelf
--    Copies the starter's content so a school that adopts it gets a complete
--    card. Idempotent: re-running never duplicates the design or its content.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_classic UUID;
  v_new UUID;
  v_cat RECORD;
  v_new_cat UUID;
BEGIN
  SELECT id
    INTO v_classic
    FROM public.developmental_templates
   WHERE is_platform = TRUE
     AND name = 'Early Years Developmental Assessment'
     AND deleted_at IS NULL
   ORDER BY created_at
   LIMIT 1;

  -- If the starter was renamed, fall back to the oldest classic platform design.
  IF v_classic IS NULL THEN
    SELECT id
      INTO v_classic
      FROM public.developmental_templates
     WHERE is_platform = TRUE
       AND theme = 'classic'
       AND deleted_at IS NULL
     ORDER BY created_at
     LIMIT 1;
  END IF;

  IF v_classic IS NULL THEN
    RETURN;
  END IF;

  SELECT id
    INTO v_new
    FROM public.developmental_templates
   WHERE is_platform = TRUE
     AND name = 'Colourful Early Years'
     AND deleted_at IS NULL
   LIMIT 1;

  IF v_new IS NULL THEN
    INSERT INTO public.developmental_templates
      (school_id, name, description, is_platform, is_active, theme)
    VALUES
      (NULL,
       'Colourful Early Years',
       'A brighter Early Years card with a colour and icon for each developmental area.',
       TRUE, TRUE, 'colourful')
    RETURNING id INTO v_new;
  ELSE
    UPDATE public.developmental_templates
       SET theme = 'colourful', updated_at = NOW()
     WHERE id = v_new;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.developmental_rating_options WHERE template_id = v_new
  ) THEN
    INSERT INTO public.developmental_rating_options
      (school_id, template_id, label, display_order, is_active)
    SELECT NULL, v_new, label, display_order, is_active
      FROM public.developmental_rating_options
     WHERE template_id = v_classic
     ORDER BY display_order;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.developmental_categories WHERE template_id = v_new
  ) THEN
    FOR v_cat IN
      SELECT *
        FROM public.developmental_categories
       WHERE template_id = v_classic
       ORDER BY display_order
    LOOP
      INSERT INTO public.developmental_categories
        (school_id, template_id, name, description, display_order, is_active)
      VALUES
        (NULL, v_new, v_cat.name, v_cat.description, v_cat.display_order, v_cat.is_active)
      RETURNING id INTO v_new_cat;

      INSERT INTO public.developmental_statements
        (school_id, category_id, text, display_order, is_active)
      SELECT NULL, v_new_cat, text, display_order, is_active
        FROM public.developmental_statements
       WHERE category_id = v_cat.id
       ORDER BY display_order;
    END LOOP;
  END IF;
END $$;

-- ============================================================================
