-- ============================================================================
-- 098 — Developmental statement cap: 20 -> 25
-- ============================================================================
-- Forward-only and additive. See supabase/migrations/README.md.
--
-- WHY
--   A school's Early Years curriculum can need more than twenty indicators. The
--   card still renders one A4 page: the renderer compacts row heights above 19
--   statements (22px, then 21px), so twenty-five single-line indicators fit.
--
--   The cap is the limit of record. The app's `MAX_STATEMENTS` is raised to 25 in
--   the same change, and the editor, API validation and this trigger all agree.
--
-- NO EXISTING TEMPLATE OR CARD IS CHANGED.
-- ============================================================================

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

  IF existing >= 25 THEN
    RAISE EXCEPTION
      'A developmental card holds at most 25 statements (one A4 page). Deactivate one before adding another.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

-- ============================================================================
