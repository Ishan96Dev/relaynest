-- Reference-photo image design (YouTube thumbnails, banners, posters), paid image providers with per-workspace API keys,
-- and the per-chat state for the Telegram guided design flow.

-- ---------- 1. providers: allow Google Gemini and OpenAI, which need the workspace's own API key ----------
do $$
declare r record;
begin
  for r in
    select conrelid::regclass as tbl, conname
    from pg_constraint
    where contype = 'c'
      and conrelid in ('public.ai_models'::regclass, 'public.ai_usage_events'::regclass)
      and pg_get_constraintdef(oid) ilike '%source%'
      and pg_get_constraintdef(oid) ilike '%nvidia%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.ai_models drop constraint if exists ai_models_source_slug_check;
alter table public.ai_models add constraint ai_models_source_slug_check check (source ~ '^[a-z0-9_-]{2,40}$');
alter table public.ai_usage_events drop constraint if exists ai_usage_events_source_slug_check;
alter table public.ai_usage_events add constraint ai_usage_events_source_slug_check check (source ~ '^[a-z0-9_-]{2,40}$');

alter table public.ai_providers
  add column if not exists requires_user_key boolean not null default false,
  add column if not exists is_paid boolean not null default false,
  add column if not exists key_help_url text;

insert into public.ai_providers (source, display_name, chat_base_url, media_base_url, env_key_name, supports_thinking_toggle, is_active, requires_user_key, is_paid, key_help_url) values
  ('google', 'Google Gemini', 'https://generativelanguage.googleapis.com/v1beta', 'https://generativelanguage.googleapis.com/v1beta', 'GEMINI_API_KEY', false, true, true, true, 'https://aistudio.google.com/apikey'),
  ('openai', 'OpenAI', 'https://api.openai.com/v1', 'https://api.openai.com/v1', 'OPENAI_API_KEY', false, true, true, true, 'https://platform.openai.com/api-keys')
on conflict (source) do update set
  display_name = excluded.display_name,
  chat_base_url = excluded.chat_base_url,
  media_base_url = excluded.media_base_url,
  env_key_name = excluded.env_key_name,
  is_active = excluded.is_active,
  requires_user_key = excluded.requires_user_key,
  is_paid = excluded.is_paid,
  key_help_url = excluded.key_help_url;

-- ---------- 2. image editing models (free open-source first, paid as fallbacks) ----------
insert into public.ai_models (
  slug, name, provider_key, provider_name, source, source_url, api_model_id, model_type, badge, description,
  capabilities, params_label, context_tokens, max_output_tokens, input_modalities, output_modalities,
  is_free, is_open_source, is_featured, is_thinking, default_temperature, default_max_tokens,
  license, deployment, released_at, source_updated_at, sort_order, is_active, endpoint_path
) values
  ('flux-1-kontext-dev', 'FLUX.1 Kontext dev', 'blackforest', 'Black Forest Labs', 'nvidia', 'https://build.nvidia.com/black-forest-labs/flux_1-kontext-dev', 'black-forest-labs/flux.1-kontext-dev', 'image_generation', 'Photo to Image',
   'Open-weight image editing model: send your photo and a prompt to keep your face and rebuild the scene, perfect for YouTube thumbnails, banners and posters.',
   array['Image Generation', 'Image Editing', 'Reference Photo']::text[], '12B', null, null, array['Text', 'Image']::text[], array['Image']::text[],
   true, true, true, false, 0, 256, 'FLUX.1 Kontext [dev] Non-Commercial License; NVIDIA API Trial Terms', array['NVIDIA NIM', 'Hugging Face']::text[], date '2025-06-26', date '2026-11-20', 91, true, '/genai/black-forest-labs/flux.1-kontext-dev'),
  ('gemini-2-5-flash-image', 'Gemini 2.5 Flash Image', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/image-generation', 'gemini-2.5-flash-image', 'image_generation', 'Paid · Needs API key',
   'Google''s image model ("Nano Banana") with excellent text rendering and multi-photo reference editing. Requires your own Gemini API key.',
   array['Image Generation', 'Image Editing', 'Reference Photo', 'Text Rendering']::text[], null, null, null, array['Text', 'Image']::text[], array['Image']::text[],
   false, false, false, false, 0, 256, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2025-08-26', date '2026-11-20', 120, true, '/models/gemini-2.5-flash-image:generateContent'),
  ('gpt-image-1', 'GPT Image 1', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/guides/image-generation', 'gpt-image-1', 'image_generation', 'Paid · Needs API key',
   'OpenAI''s image model, the engine behind ChatGPT image creation, with multi-photo reference editing. Requires your own OpenAI API key.',
   array['Image Generation', 'Image Editing', 'Reference Photo', 'Text Rendering']::text[], null, null, null, array['Text', 'Image']::text[], array['Image']::text[],
   false, false, false, false, 0, 256, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2025-04-23', date '2026-11-20', 122, true, '/images/edits')
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  capabilities = excluded.capabilities,
  input_modalities = excluded.input_modalities,
  badge = excluded.badge,
  is_active = excluded.is_active,
  endpoint_path = excluded.endpoint_path,
  sort_order = excluded.sort_order;

update public.ai_models set fallback_model_slug = 'flux-3-image-klein' where slug = 'flux-1-kontext-dev';

-- ---------- 3. per-workspace provider API keys (encrypted; only the server reads them) ----------
create table if not exists public.ai_provider_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source text not null references public.ai_providers(source) on delete cascade,
  encrypted_key text not null,
  key_hint text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, source)
);
drop trigger if exists ai_provider_keys_updated on public.ai_provider_keys;
create trigger ai_provider_keys_updated before update on public.ai_provider_keys
  for each row execute function public.set_updated_at();
alter table public.ai_provider_keys enable row level security;
revoke all on public.ai_provider_keys from anon, authenticated;

-- ---------- 4. AI agents: owner's default reference photo (face / channel logo) ----------
alter table public.ai_agents
  add column if not exists reference_image_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('agent-references', 'agent-references', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------- 5. Telegram guided design flow: per-chat state ----------
create table if not exists public.bot_design_sessions (
  bot_id uuid not null references public.bots(id) on delete cascade,
  chat_id text not null,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  command text,
  step text check (step is null or step in ('photo', 'topic', 'style')),
  topic text,
  style text,
  ref_file_ids jsonb not null default '[]'::jsonb,
  last_result_file_id text,
  last_prompt text,
  updated_at timestamptz not null default now(),
  primary key (bot_id, chat_id)
);
create index if not exists bot_design_sessions_updated_idx on public.bot_design_sessions (updated_at);
alter table public.bot_design_sessions enable row level security;
revoke all on public.bot_design_sessions from anon, authenticated;
