-- ============================================================================
-- 087 — Move one school's multi-attempt CBT assessments from `latest` to `best`
-- ============================================================================
-- Forward-only and idempotent. See supabase/migrations/README.md.
--
-- WHY
--   086 changed the DEFAULT rule for new assessments only. This school already
--   had 18 assessments that allow retakes, all created while `latest` was the
--   default. Under `latest`, a later sit replaces an earlier one whatever it
--   scored: in this school a pupil's 48 was replaced by a 9 from a second sit
--   that began one minute after the first was submitted, and the 9 was published
--   into the report card.
--
--   The school has asked for `best` on papers that allow retakes: the highest
--   score stands, so a retake can never lower a mark. Their one-attempt papers are
--   untouched — the rule cannot matter when only one sit is possible.
--
-- WHAT IT CHANGES
--   `official_attempt_rule` on that school's assessments where `max_attempts > 1`
--   and the rule is still `latest`. No attempt, result, score or report card is
--   read or rewritten.
--
-- WHAT IT DOES NOT DO
--   It does not re-decide an official attempt that is already flagged. Promotion
--   runs when an attempt is marked or a result is published, so the new rule takes
--   effect on the next of those. Re-publishing a paper is what applies it to
--   scores that already exist, and that is the school's call, not a migration's.
--
-- SCHOOL IS MATCHED BY NAME on purpose: staging and production are separate
-- databases with different ids for the same school. An UPDATE that matches
-- nothing on staging is the correct outcome there.
-- ============================================================================

UPDATE public.cbt_assessments AS a
   SET official_attempt_rule = 'best'
  FROM public.schools AS s
 WHERE s.id = a.school_id
   AND s.name ILIKE 'Creamsville%'
   AND a.max_attempts > 1
   AND a.official_attempt_rule = 'latest';
