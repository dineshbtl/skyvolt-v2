-- Optional: dedicated settings column for workflow toggles.
-- Until applied, installationWorkflowMode is stored in projects.assignments JSONB (see lib/server/project-settings.ts).
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.projects.settings IS
  'Project workflow flags. installationWorkflowMode: pre_assigned | self_service';
