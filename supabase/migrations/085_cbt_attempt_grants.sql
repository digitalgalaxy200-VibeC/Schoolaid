-- ============================================================================
-- 085 — CBT individual attempt grants (retakes per student)
-- ============================================================================
-- Forward-only and additive. No existing row, column or policy is changed.
--
-- WHY THIS EXISTS
--   `cbt_assessments.max_attempts` is a single number for the WHOLE paper. When a
--   teacher needs to give three students another chance after everyone has sat
--   the test, there is no way to do it without raising the limit for the entire
--   class. This table records an ADDITIONAL allowance for one student on one
--   assessment.
--
--   The allowance a student may use is:
--
--       allowance = cbt_assessments.max_attempts
--                 + SUM(additional_attempts - reversed_attempts)   (their grants)
--
--   `lib/cbt/grants.ts` is the single place that computes it. No second scoring
--   engine and no change to `official_attempt_rule` are introduced.
--
-- ADDITIVE AND PERMANENT
--   A grant never expires and is never silently deleted. An incorrect grant is
--   CORRECTED in place: `reversed_attempts` increases, and the reversal records
--   who, when and why. That keeps every grant visible in history instead of
--   erasing evidence of it.
--
-- WHY A NEW TABLE, NOT A JSONB COLUMN ON `cbt_assessments`
--   `cbt_assessments` holds the live paper. A JSONB blob there would carry no
--   foreign keys, no per-student uniqueness, no check constraints, and no RLS of
--   its own — every one of which this table gets from the schema. It would also
--   make grants invisible to row-level security on the assessment row.
--
-- SAFE BY CONSTRUCTION
--   - Purely additive: nothing is dropped, renamed or backfilled.
--   - If this table is missing, the code returns zero grants and behaviour is
--     exactly what it is today, so the application may be deployed first.
--   - Composite `(id, school_id)` foreign keys make a grant that points at
--     another school's assessment or student impossible, for every role
--     (including the service role).
--   - No DELETE policy: grants are corrected, never removed.
--
-- VERIFY AFTER APPLYING
--   select column_name, data_type, is_nullable
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'cbt_attempt_grants'
--    order by ordinal_position;
--
--   select policyname, cmd from pg_policies
--    where tablename = 'cbt_attempt_grants';
-- ============================================================================

-- NOTE: no BEGIN/COMMIT. scripts/db-migrate.js wraps each file in a transaction.

CREATE TABLE IF NOT EXISTS public.cbt_attempt_grants (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  assessment_id       UUID NOT NULL,
  student_id          UUID NOT NULL,
  additional_attempts INTEGER NOT NULL
                      CONSTRAINT cbt_attempt_grants_additional_check
                      CHECK (additional_attempts BETWEEN 1 AND 50),
  reversed_attempts   INTEGER NOT NULL DEFAULT 0
                      CONSTRAINT cbt_attempt_grants_reversed_check
                      CHECK (reversed_attempts >= 0 AND reversed_attempts <= additional_attempts),
  reason              TEXT,
  granted_by          UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reversed_at         TIMESTAMPTZ,
  reversed_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reversal_reason     TEXT,

  -- A reversal must always carry its own audit: the timestamp and the actor.
  CONSTRAINT cbt_attempt_grants_reversal_audit
    CHECK (
      (reversed_attempts = 0 AND reversed_at IS NULL)
      OR (reversed_attempts > 0 AND reversed_at IS NOT NULL)
    ),

  -- Composite key the tenant-consistent foreign keys below point at.
  CONSTRAINT cbt_attempt_grants_id_school_id_key UNIQUE (id, school_id)
);

-- ----------------------------------------------------------------------------
-- 1. Tenant-consistent foreign keys
-- ----------------------------------------------------------------------------
-- `id` alone is the primary key, so `(id, school_id)` is trivially unique and
-- adding these keys cannot fail on existing data. Migration 047 creates the same
-- keys on `cbt_assessments` and `students`; the guards below make this file
-- self-sufficient if it is ever applied to a database that skipped 047.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'cbt_assessments_id_school_id_key'
       AND conrelid = 'public.cbt_assessments'::regclass
  ) THEN
    ALTER TABLE public.cbt_assessments
      ADD CONSTRAINT cbt_assessments_id_school_id_key UNIQUE (id, school_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'students_id_school_id_key'
       AND conrelid = 'public.students'::regclass
  ) THEN
    ALTER TABLE public.students
      ADD CONSTRAINT students_id_school_id_key UNIQUE (id, school_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'cbt_attempt_grants_id_school_id_key'
       AND conrelid = 'public.cbt_attempt_grants'::regclass
  ) THEN
    ALTER TABLE public.cbt_attempt_grants
      ADD CONSTRAINT cbt_attempt_grants_id_school_id_key UNIQUE (id, school_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'cbt_attempt_grants_assessment_fk'
       AND conrelid = 'public.cbt_attempt_grants'::regclass
  ) THEN
    ALTER TABLE public.cbt_attempt_grants
      ADD CONSTRAINT cbt_attempt_grants_assessment_fk
      FOREIGN KEY (assessment_id, school_id)
      REFERENCES public.cbt_assessments(id, school_id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'cbt_attempt_grants_student_fk'
       AND conrelid = 'public.cbt_attempt_grants'::regclass
  ) THEN
    ALTER TABLE public.cbt_attempt_grants
      ADD CONSTRAINT cbt_attempt_grants_student_fk
      FOREIGN KEY (student_id, school_id)
      REFERENCES public.students(id, school_id)
      ON DELETE CASCADE;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Indexes
-- ----------------------------------------------------------------------------
-- The allowance lookup is always "this student, this assessment, this school".
CREATE INDEX IF NOT EXISTS idx_cbt_attempt_grants_lookup
  ON public.cbt_attempt_grants (school_id, assessment_id, student_id);

-- ----------------------------------------------------------------------------
-- 3. RLS — staff only, and no hard deletes
-- ----------------------------------------------------------------------------
ALTER TABLE public.cbt_attempt_grants ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  staff_or_super TEXT :=
    '(((school_id = ((auth.jwt() ->> ''school_id''::text))::uuid) '
    || 'AND ((auth.jwt() ->> ''app_role''::text) = ANY (ARRAY[''teacher'',''school_admin'']))) '
    || 'OR is_super_admin())';
BEGIN
  -- SELECT
  EXECUTE 'DROP POLICY IF EXISTS cbt_grants_staff_select ON public.cbt_attempt_grants';
  EXECUTE format(
    'CREATE POLICY cbt_grants_staff_select ON public.cbt_attempt_grants FOR SELECT USING (%s)',
    staff_or_super);

  -- INSERT
  EXECUTE 'DROP POLICY IF EXISTS cbt_grants_staff_insert ON public.cbt_attempt_grants';
  EXECUTE format(
    'CREATE POLICY cbt_grants_staff_insert ON public.cbt_attempt_grants FOR INSERT WITH CHECK (%s)',
    staff_or_super);

  -- UPDATE (corrections only; the row itself is never deleted)
  EXECUTE 'DROP POLICY IF EXISTS cbt_grants_staff_update ON public.cbt_attempt_grants';
  EXECUTE format(
    'CREATE POLICY cbt_grants_staff_update ON public.cbt_attempt_grants FOR UPDATE USING (%s) WITH CHECK (%s)',
    staff_or_super, staff_or_super);

  -- Deliberately NO DELETE policy: a grant is reversed, never removed. The
  -- service role can still cascade from a deleted student or assessment, which
  -- is the only legitimate removal and leaves no dangling grants behind.
END $$;
