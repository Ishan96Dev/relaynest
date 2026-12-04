-- 1. Add Google Gemini & OpenAI text, multimodal, reasoning, and OCR models to the catalog
-- 2. Point Google's OpenAI-compatible chat_base_url at /v1beta/openai while keeping media_base_url at /v1beta
-- 3. Add per-workspace monthly spend limits for paid models (USD + INR preference + hard-stop guard)

update public.ai_providers
set chat_base_url = 'https://generativelanguage.googleapis.com/v1beta/openai',
    media_base_url = 'https://generativelanguage.googleapis.com/v1beta'
where source = 'google';

insert into public.ai_models (
  slug, name, provider_key, provider_name, source, source_url, api_model_id, model_type, badge, description,
  capabilities, params_label, context_tokens, max_output_tokens, input_modalities, output_modalities,
  is_free, is_open_source, is_featured, is_thinking, default_temperature, default_max_tokens,
  license, deployment, released_at, source_updated_at, sort_order, is_active, endpoint_path
) values
  ('gemini-2-5-flash', 'Gemini 2.5 Flash', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models#gemini-2.5-flash', 'gemini-2.5-flash', 'multimodal', 'Paid · Vision & OCR',
   'Fast 1M-context multimodal model for Telegram bots, Playground chat, document/receipt OCR, chart reading and reasoning. Requires your Gemini API key.',
   array['Chat', 'Vision', 'OCR', 'Reasoning', 'Coding', 'Agentic', 'Function Calling']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, true, 0.5, 2048, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2025-06-17', date '2026-11-20', 110, true, '/chat/completions'),
  ('gemini-2-5-pro', 'Gemini 2.5 Pro', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models#gemini-2.5-pro', 'gemini-2.5-pro', 'multimodal', 'Paid · Pro OCR',
   'Google''s flagship 1M-context reasoning, coding, and high-precision document/table OCR model. Requires your Gemini API key.',
   array['Reasoning', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Chat']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, true, 0.4, 4096, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2025-06-17', date '2026-11-20', 112, true, '/chat/completions'),
  ('gemini-2-5-flash-lite', 'Gemini 2.5 Flash-Lite', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models#gemini-2.5-flash-lite', 'gemini-2.5-flash-lite', 'multimodal', 'Paid · Fast OCR',
   'Ultra-low-cost, low-latency 1M-context Gemini model tuned for high-volume Telegram bots and fast image/PDF OCR. Requires your Gemini API key.',
   array['Chat', 'Vision', 'OCR', 'Agentic']::text[], null, 1048576, 65536, array['Text', 'Image', 'Audio']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2025-07-22', date '2026-11-20', 114, true, '/chat/completions'),
  ('gpt-4-1', 'GPT-4.1', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models/gpt-4.1', 'gpt-4.1', 'multimodal', 'Paid · Flagship',
   'OpenAI''s flagship 1M-context multimodal model with top-tier instruction following, coding, agentic tool use, and visual OCR. Requires your OpenAI API key.',
   array['Chat', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Reasoning']::text[], null, 1047576, 32768, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.4, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2025-04-14', date '2026-11-20', 116, true, '/chat/completions'),
  ('gpt-4-1-mini', 'GPT-4.1 mini', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models/gpt-4.1-mini', 'gpt-4.1-mini', 'multimodal', 'Paid · Fast OCR',
   'Fast, cost-efficient 1M-context OpenAI multimodal model for Telegram bots, structured extraction, and accurate image OCR. Requires your OpenAI API key.',
   array['Chat', 'Vision', 'OCR', 'Coding', 'Function Calling']::text[], null, 1047576, 32768, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2025-04-14', date '2026-11-20', 117, true, '/chat/completions'),
  ('gpt-4o', 'GPT-4o', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models/gpt-4o', 'gpt-4o', 'multimodal', 'Paid · Vision & OCR',
   'OpenAI''s versatile omni-modal model prized for sharp image understanding, handwriting/document OCR, and natural conversation. Requires your OpenAI API key.',
   array['Chat', 'Vision', 'OCR', 'Function Calling', 'Coding']::text[], null, 128000, 16384, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2024-05-13', date '2026-11-20', 118, true, '/chat/completions'),
  ('o4-mini', 'OpenAI o4-mini', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models/o4-mini', 'o4-mini', 'multimodal', 'Paid · Reasoning',
   'Fast visual & mathematical reasoning model that thinks through STEM problems, complex charts, whiteboard OCR, and code. Requires your OpenAI API key.',
   array['Reasoning', 'Coding', 'Vision', 'OCR', 'Chat']::text[], null, 200000, 100000, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, true, 1.0, 4096, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2025-04-16', date '2026-11-20', 119, true, '/chat/completions')
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  capabilities = excluded.capabilities,
  context_tokens = excluded.context_tokens,
  max_output_tokens = excluded.max_output_tokens,
  input_modalities = excluded.input_modalities,
  badge = excluded.badge,
  is_active = excluded.is_active,
  endpoint_path = excluded.endpoint_path,
  sort_order = excluded.sort_order;

-- ---------- per-workspace monthly spend limits for paid AI providers ----------
create table if not exists public.workspace_ai_budgets (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  monthly_limit_usd numeric(12,4) check (monthly_limit_usd is null or monthly_limit_usd >= 0),
  preferred_currency text not null default 'INR' check (preferred_currency in ('USD', 'INR')),
  alert_threshold_pct integer not null default 80 check (alert_threshold_pct between 10 and 100),
  hard_stop boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists workspace_ai_budgets_updated on public.workspace_ai_budgets;
create trigger workspace_ai_budgets_updated before update on public.workspace_ai_budgets
  for each row execute function public.set_updated_at();

alter table public.workspace_ai_budgets enable row level security;
drop policy if exists "members read workspace budget" on public.workspace_ai_budgets;
create policy "members read workspace budget" on public.workspace_ai_budgets
  for select to authenticated using (public.is_workspace_member(workspace_id));
drop policy if exists "admins write workspace budget" on public.workspace_ai_budgets;
create policy "admins write workspace budget" on public.workspace_ai_budgets
  for all to authenticated
  using (public.is_workspace_member(workspace_id, array['owner', 'admin']))
  with check (public.is_workspace_member(workspace_id, array['owner', 'admin']));
revoke all on public.workspace_ai_budgets from anon, authenticated;
grant select, insert, update, delete on public.workspace_ai_budgets to authenticated;
