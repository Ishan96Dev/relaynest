-- Track live validation status for workspace-supplied provider API keys so the Model Catalog UI
-- can display Active / Invalid / Quota Exceeded indicators synced with Supabase.

alter table public.ai_provider_keys
  add column if not exists validation_status text not null default 'unverified'
    check (validation_status in ('valid', 'invalid', 'quota_exceeded', 'error', 'unverified')),
  add column if not exists validation_message text,
  add column if not exists validated_at timestamptz,
  add column if not exists latency_ms integer;
