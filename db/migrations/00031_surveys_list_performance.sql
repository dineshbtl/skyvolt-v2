-- List/search performance for surveys (~9k+ rows under concurrent load).
-- Apply in Supabase SQL editor, then reload PostgREST schema cache.

CREATE INDEX IF NOT EXISTS idx_surveys_project_created
  ON public.surveys (project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_surveys_project_installer
  ON public.surveys (project_id, installer_id)
  WHERE installer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_surveys_service_no
  ON public.surveys (service_no);

-- Trigram search for ilike filters (beneficiary_name, service_no).
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_surveys_beneficiary_name_trgm
  ON public.surveys USING gin (beneficiary_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_surveys_service_no_trgm
  ON public.surveys USING gin (service_no gin_trgm_ops);
