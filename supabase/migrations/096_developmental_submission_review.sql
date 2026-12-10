-- ============================================================================
-- 096 — Developmental report cards: submit for approval
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   Academic report cards have a deliberate gate: a teacher saves, submits, the
--   School Admin approves or returns, and only then can the class be published.
--   Developmental cards had none — ticks were live the moment they were saved and
--   the admin could publish at any time. This gives the developmental card the
--   same chain:
--
--     draft / returned  -> teacher edits
--     pending_approval  -> teacher is locked out
--     approved          -> School Admin may publish
--     published         -> parents see the active publication
--     retracted         -> corrections, then submit again
--
-- WHAT IT ADDS
--   * the three review states on `developmental_submissions`;
--   * who submitted, who reviewed, when, and the return reason;
--   * a check constraint that keeps the vocabulary closed.
--
-- Existing rows keep their status: a published class stays published, a draft
-- stays draft. No existing card is touched.
-- ============================================================================

ALTER TABLE public.developmental_submissions
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS return_reason TEXT;

ALTER TABLE public.developmental_submissions
  DROP CONSTRAINT IF EXISTS developmental_submissions_status_check;
ALTER TABLE public.developmental_submissions
  ADD CONSTRAINT developmental_submissions_status_check
  CHECK (
    status IN (
      'draft',
      'returned',
      'pending_approval',
      'approved',
      'published',
      'retracted'
    )
  );

COMMENT ON COLUMN public.developmental_submissions.return_reason IS
  'Why the School Admin returned the class to the teacher. Cleared on resubmission.';

-- ============================================================================
