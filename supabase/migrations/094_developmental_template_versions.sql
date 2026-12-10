-- ============================================================================
-- 094 — Developmental template versions
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   A published developmental card already freezes its full content (headings,
--   statements, rating labels, ticks), so the card itself is safe without this.
--   What it could not answer is "which version of the template produced this
--   card?". This adds the smallest thing that answers that: a counter on the
--   template, and the counter's value copied onto the publish record and each
--   frozen card.
--
-- WHAT CHANGES
--   * `developmental_templates.version` starts at 1 and is bumped by the app on
--     every save of an existing template.
--   * `developmental_submissions.template_version` and
--     `developmental_published_cards.template_version` record the version that
--     was in force when the card was issued.
--
-- WHAT DOES NOT CHANGE
--   * No existing row is rewritten. Existing templates read as version 1 and
--     existing published cards keep NULL, which means "issued before tracking".
--   * Nothing is deleted, renamed or reassigned.
-- ============================================================================

ALTER TABLE public.developmental_templates
  ADD COLUMN IF NOT EXISTS version INT NOT NULL DEFAULT 1;

ALTER TABLE public.developmental_submissions
  ADD COLUMN IF NOT EXISTS template_version INT;

ALTER TABLE public.developmental_published_cards
  ADD COLUMN IF NOT EXISTS template_version INT;

COMMENT ON COLUMN public.developmental_templates.version IS
  'Bumped each time the school saves this template. 1 for templates created before tracking.';

COMMENT ON COLUMN public.developmental_published_cards.template_version IS
  'Template version used when this card was issued. NULL = issued before version tracking.';

-- ============================================================================
