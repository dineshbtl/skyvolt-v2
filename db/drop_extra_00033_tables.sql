-- Drop the 5 extra tables and extra columns added by 00033 so the DB
-- matches the exact V1 schema (00001-00032).
-- Run once as postgres/root, then reload PostgREST schema.

ALTER TABLE public.house_material_delivery
  DROP COLUMN IF EXISTS location_id,
  DROP COLUMN IF EXISTS section_id,
  DROP COLUMN IF EXISTS village_supervisor_id,
  DROP COLUMN IF EXISTS from_dispatch_id;

ALTER TABLE public.material_dispatch
  DROP CONSTRAINT IF EXISTS material_dispatch_tier_check,
  DROP COLUMN IF EXISTS dispatch_tier,
  DROP COLUMN IF EXISTS section_id,
  DROP COLUMN IF EXISTS to_user_id,
  DROP COLUMN IF EXISTS parent_dispatch_id,
  DROP COLUMN IF EXISTS received_at,
  DROP COLUMN IF EXISTS received_by;

ALTER TABLE public.surveys
  DROP COLUMN IF EXISTS section_id,
  DROP COLUMN IF EXISTS location_id;

ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS parent_user_id;

DROP TABLE IF EXISTS public.material_tracking_events;
DROP TABLE IF EXISTS public.location_assignments;
DROP TABLE IF EXISTS public.supervisor_sections;
DROP TABLE IF EXISTS public.locations;
DROP TABLE IF EXISTS public.sections;

NOTIFY pgrst, 'reload schema';
