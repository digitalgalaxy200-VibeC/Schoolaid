-- ============================================================================
-- 095 — Immutable developmental publication history
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   Republishing a developmental card used to delete the previous snapshot and
--   insert a new one, and withdrawing deleted the cards outright. An issued card
--   could therefore change or disappear with no trace. This turns the published
--   table into an append-only ledger:
--
--     * every issue creates a new `publication_version` row;
--     * the previous active row becomes `superseded` (kept);
--     * retraction marks the active row `retracted` (kept);
--     * a trigger refuses any change to a frozen snapshot.
--
--   Template version and publication version stay separate: the first identifies
--   the assessment structure, the second identifies the issued card.
--
-- NOTHING IS DELETED. Existing cards become version 1 / active.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Cards become an append-only ledger
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_published_cards
  ADD COLUMN IF NOT EXISTS publication_version INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS supersedes_id UUID
      REFERENCES public.developmental_published_cards(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS superseded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS correction_reason TEXT,
  ADD COLUMN IF NOT EXISTS issued_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retracted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retracted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retraction_reason TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.developmental_published_cards'::regclass
       AND conname = 'developmental_published_cards_status_check'
  ) THEN
    ALTER TABLE public.developmental_published_cards
      ADD CONSTRAINT developmental_published_cards_status_check
      CHECK (status IN ('active', 'superseded', 'retracted'));
  END IF;
END $$;

-- The old rule allowed exactly one card per student per term, which is what
-- forced replacement. Replace it with one row per version plus one active row.
ALTER TABLE public.developmental_published_cards
  DROP CONSTRAINT IF EXISTS developmental_published_cards_student_id_term_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_dev_cards_student_term_version
  ON public.developmental_published_cards (student_id, term_id, publication_version);

CREATE UNIQUE INDEX IF NOT EXISTS uq_dev_cards_one_active
  ON public.developmental_published_cards (student_id, term_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_dev_cards_history
  ON public.developmental_published_cards (student_id, term_id, publication_version DESC);

-- ----------------------------------------------------------------------------
-- 2. The class-level publish switch learns about versions and retraction
-- ----------------------------------------------------------------------------
ALTER TABLE public.developmental_submissions
  ADD COLUMN IF NOT EXISTS publication_version INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retracted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retracted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retraction_reason TEXT;

ALTER TABLE public.developmental_submissions
  DROP CONSTRAINT IF EXISTS developmental_submissions_status_check;
ALTER TABLE public.developmental_submissions
  ADD CONSTRAINT developmental_submissions_status_check
  CHECK (status IN ('draft', 'published', 'retracted'));

UPDATE public.developmental_submissions
   SET publication_version = 1
 WHERE status = 'published' AND publication_version = 0;

-- ----------------------------------------------------------------------------
-- 3. Snapshot immutability — enforced by the database, not by convention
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

DROP TRIGGER IF EXISTS trg_guard_developmental_card_immutability
  ON public.developmental_published_cards;
CREATE TRIGGER trg_guard_developmental_card_immutability
  BEFORE UPDATE ON public.developmental_published_cards
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_developmental_card_immutability();

-- ----------------------------------------------------------------------------
-- 4. Issue a publication (initial, correction or reissue) atomically
--    Locking the submission row makes two simultaneous publishes produce
--    version N and N+1 instead of colliding on the same number.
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
BEGIN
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
    template_name, template_version, publication_version, status,
    supersedes_id, correction_reason, issued_by,
    ratings, rows, attendance, teacher_remark, principal_remark,
    vacation, resumption, published_at
  )
  SELECT
    p_school_id, s.id, (c->>'student_id')::UUID, p_term_id, p_class_id,
    p_template_name, p_template_version, v_next, 'active',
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
         'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), '')
       ));
  END IF;

  RETURN v_next;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Retract without deleting
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.retract_developmental_publication(
  p_school_id UUID,
  p_class_id UUID,
  p_term_id UUID,
  p_actor UUID,
  p_reason TEXT
) RETURNS INT
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_version INT;
BEGIN
  SELECT publication_version
    INTO v_version
    FROM public.developmental_submissions
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id
     AND status = 'published'
   FOR UPDATE;

  IF v_version IS NULL THEN
    RAISE EXCEPTION 'Nothing is published for this class and term.'
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.developmental_published_cards
     SET status = 'retracted',
         retracted_at = NOW(),
         retracted_by = p_actor,
         retraction_reason = NULLIF(BTRIM(COALESCE(p_reason, '')), '')
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id
     AND status = 'active';

  UPDATE public.developmental_submissions
     SET status = 'retracted',
         retracted_by = p_actor,
         retracted_at = NOW(),
         retraction_reason = NULLIF(BTRIM(COALESCE(p_reason, '')), ''),
         updated_at = NOW()
   WHERE school_id = p_school_id
     AND class_id = p_class_id
     AND term_id = p_term_id;

  IF p_actor IS NOT NULL THEN
    INSERT INTO public.report_card_audit_logs
      (school_id, class_id, term_id, user_id, action, details)
    VALUES
      (p_school_id, p_class_id, p_term_id, p_actor, 'developmental_retract',
       jsonb_build_object(
         'publication_version', v_version,
         'reason', NULLIF(BTRIM(COALESCE(p_reason, '')), '')
       ));
  END IF;

  RETURN v_version;
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Parents see the active publication only
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "student reads own developmental card"
  ON public.developmental_published_cards;
DROP POLICY IF EXISTS "student reads own active developmental card"
  ON public.developmental_published_cards;

CREATE POLICY "student reads own active developmental card"
  ON public.developmental_published_cards
  FOR SELECT
  USING (
    status = 'active'
    AND EXISTS (
      SELECT 1
        FROM public.students s
        JOIN public.profiles p ON p.id = s.profile_id
       WHERE s.id = public.developmental_published_cards.student_id
         AND p.id = auth.uid()
    )
  );

-- ============================================================================
