-- Paste into Supabase SQL editor and run once.
-- Then reload PostgREST schema cache and verify:
--   SELECT id, latest_installation_status FROM public.surveys LIMIT 1;

-- === 00031_surveys_list_performance.sql ===

CREATE INDEX IF NOT EXISTS idx_surveys_project_created
  ON public.surveys (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_surveys_project_installer
  ON public.surveys (project_id, installer_id)
  WHERE installer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_surveys_service_no
  ON public.surveys (service_no);

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_surveys_beneficiary_name_trgm
  ON public.surveys USING gin (beneficiary_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_surveys_service_no_trgm
  ON public.surveys USING gin (service_no gin_trgm_ops);

-- === 00032_surveys_latest_installation_denorm.sql ===

ALTER TABLE public.surveys
  ADD COLUMN IF NOT EXISTS latest_installation_id TEXT REFERENCES public.installations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS latest_installation_status public.installation_status;

CREATE INDEX IF NOT EXISTS idx_surveys_latest_installation_status
  ON public.surveys (project_id, latest_installation_status)
  WHERE latest_installation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.refresh_survey_latest_installation(p_survey_id TEXT)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_id TEXT;
  v_status public.installation_status;
BEGIN
  IF p_survey_id IS NULL OR btrim(p_survey_id) = '' THEN
    RETURN;
  END IF;

  SELECT i.id, i.status
  INTO v_id, v_status
  FROM public.installations i
  WHERE i.survey_id = p_survey_id
  ORDER BY i.created_at DESC NULLS LAST, i.id DESC
  LIMIT 1;

  UPDATE public.surveys s
  SET
    latest_installation_id = v_id,
    latest_installation_status = v_status,
    updated_at = now()
  WHERE s.id = p_survey_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_installations_refresh_survey_latest()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.refresh_survey_latest_installation(OLD.survey_id);
    RETURN OLD;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.survey_id IS DISTINCT FROM NEW.survey_id AND OLD.survey_id IS NOT NULL THEN
    PERFORM public.refresh_survey_latest_installation(OLD.survey_id);
  END IF;

  IF NEW.survey_id IS NOT NULL THEN
    PERFORM public.refresh_survey_latest_installation(NEW.survey_id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_installations_refresh_survey_latest ON public.installations;
CREATE TRIGGER trg_installations_refresh_survey_latest
  AFTER INSERT OR UPDATE OF survey_id, status, created_at OR DELETE
  ON public.installations
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_installations_refresh_survey_latest();

UPDATE public.surveys s
SET
  latest_installation_id = li.id,
  latest_installation_status = li.status,
  updated_at = now()
FROM (
  SELECT DISTINCT ON (i.survey_id)
    i.survey_id,
    i.id,
    i.status
  FROM public.installations i
  WHERE i.survey_id IS NOT NULL
  ORDER BY i.survey_id, i.created_at DESC NULLS LAST, i.id DESC
) li
WHERE s.id = li.survey_id;

CREATE OR REPLACE VIEW public.surveys_with_latest_installation AS
SELECT
  s.*,
  s.latest_installation_id AS installation_id,
  s.latest_installation_status AS installation_status
FROM public.surveys s;

COMMENT ON VIEW public.surveys_with_latest_installation IS
  'Surveys plus denormalized latest installation id/status (read-only).';

GRANT SELECT ON public.surveys_with_latest_installation TO anon;
GRANT SELECT ON public.surveys_with_latest_installation TO authenticated;
GRANT SELECT ON public.surveys_with_latest_installation TO service_role;
