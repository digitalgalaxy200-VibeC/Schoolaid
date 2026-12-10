-- ============================================================================
-- 099 — Report card vacation & resumption dates
-- ============================================================================
-- The academic report card printed its VACATION and RESUMPTION boxes from
-- hard-coded dates. This adds two nullable columns so a school can set them on
-- the Report Card Settings screen.
--
-- Additive and nullable: existing rows keep NULL and the card falls back to "—".
-- Publication snapshots copy the settings row, so an issued card keeps the dates
-- it was published with.
-- ============================================================================

ALTER TABLE public.report_card_settings
  ADD COLUMN IF NOT EXISTS vacation_date   DATE,
  ADD COLUMN IF NOT EXISTS resumption_date DATE;

COMMENT ON COLUMN public.report_card_settings.vacation_date IS
  'Printed in the report card VACATION box. Set on Report Card Settings.';
COMMENT ON COLUMN public.report_card_settings.resumption_date IS
  'Printed in the report card RESUMPTION box. Set on Report Card Settings.';
