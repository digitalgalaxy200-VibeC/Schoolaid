-- ============================================================================
-- 091 — Soft delete for report card designs
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   A super admin needs to remove a design from the library without destroying
--   history outright. Deleting a design should be reversible for 60 days, then
--   permanent.
--
-- WHAT THIS ADDS
--   `deleted_at` on both design tables. A non-null value hides the row from the
--   library; `purge_soft_deleted_designs()` removes rows whose `deleted_at` is
--   older than 60 days, together with the dependants 072's foreign keys do not
--   cascade.
--
-- WHAT IT DOES NOT TOUCH
--   No existing row is changed. Every current design has `deleted_at = NULL` and
--   behaves exactly as before.
-- ============================================================================

ALTER TABLE public.report_card_templates
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE public.developmental_templates
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_report_card_templates_deleted
  ON public.report_card_templates (deleted_at)
  WHERE deleted_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_developmental_templates_deleted
  ON public.developmental_templates (deleted_at)
  WHERE deleted_at IS NOT NULL;

-- ----------------------------------------------------------------------------
-- The 60-day purge.
--
-- Design dependants first: `report_card_template_versions`,
-- `school_template_assignments` and `school_template_configs` reference
-- `report_card_templates` without ON DELETE CASCADE, so deleting the template
-- alone would fail. Developmental children (categories, statements, rating
-- options) already cascade.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.purge_soft_deleted_designs()
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  cutoff TIMESTAMPTZ := NOW() - INTERVAL '60 days';
  report_cards INT := 0;
  developmental INT := 0;
BEGIN
  DELETE FROM public.report_card_template_versions
   WHERE template_id IN (
     SELECT id FROM public.report_card_templates
      WHERE deleted_at IS NOT NULL AND deleted_at < cutoff
   );

  DELETE FROM public.school_template_assignments
   WHERE template_id IN (
     SELECT id FROM public.report_card_templates
      WHERE deleted_at IS NOT NULL AND deleted_at < cutoff
   );

  DELETE FROM public.school_template_configs
   WHERE template_id IN (
     SELECT id FROM public.report_card_templates
      WHERE deleted_at IS NOT NULL AND deleted_at < cutoff
   );

  WITH gone AS (
    DELETE FROM public.report_card_templates
     WHERE deleted_at IS NOT NULL AND deleted_at < cutoff
    RETURNING 1
  )
  SELECT count(*) INTO report_cards FROM gone;

  WITH gone AS (
    DELETE FROM public.developmental_templates
     WHERE is_platform = TRUE
       AND deleted_at IS NOT NULL
       AND deleted_at < cutoff
    RETURNING 1
  )
  SELECT count(*) INTO developmental FROM gone;

  RETURN jsonb_build_object(
    'report_card_templates', report_cards,
    'developmental_templates', developmental
  );
END;
$$;

-- ============================================================================
