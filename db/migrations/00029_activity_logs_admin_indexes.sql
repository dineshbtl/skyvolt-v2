-- Admin activity log filters (Settings → Activity log)

create index if not exists idx_activity_logs_actor_created
  on public.activity_logs (actor_id, created_at desc);

create index if not exists idx_activity_logs_created
  on public.activity_logs (created_at desc);

create index if not exists idx_activity_logs_entity_type_created
  on public.activity_logs (entity_type, created_at desc);
