-- Upgrade paid catalog to active late-2026 Google Gemini (Gemini 4 / 3.8 Flash / 3.6 Flash / Nano Banana 2.1)
-- and OpenAI (GPT-6.2 Astra / Sol, GPT-6.1 Terra, GPT-6 Luna, GPT-5.6 Sol / Luna, GPT-Image-2.6 Sunburst / Flare) models,
-- migrate any agents pointing to deprecated GPT-4 / o4-mini / gpt-image-1 / Gemini 2.5 slugs, and remove deprecated rows.

insert into public.ai_models (
  slug, name, provider_key, provider_name, source, source_url, api_model_id, model_type, badge, description,
  capabilities, params_label, context_tokens, max_output_tokens, input_modalities, output_modalities,
  is_free, is_open_source, is_featured, is_thinking, default_temperature, default_max_tokens,
  license, deployment, released_at, source_updated_at, sort_order, is_active, endpoint_path
) values
  ('gemini-4-carbon', 'Gemini 4 Carbon', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models', 'gemini-4-carbon', 'multimodal', 'Paid · Flagship OCR',
   'Google''s flagship Gemini 4 heavy-reasoning multimodal model for long-horizon agentic workflows, coding, and high-precision document/table OCR. Requires your Gemini API key.',
   array['Reasoning', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Chat']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, true, 0.4, 4096, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-10-15', date '2026-12-01', 110, true, '/chat/completions'),
  ('gemini-4-neon', 'Gemini 4 Neon', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models', 'gemini-4-neon', 'multimodal', 'Paid · Fast Pro',
   'Frontier Gemini 4 intelligence tuned for rapid execution, dense multi-file coding, and sharp visual & PDF OCR. Requires your Gemini API key.',
   array['Chat', 'Reasoning', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, true, 0.45, 4096, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-10-15', date '2026-12-01', 111, true, '/chat/completions'),
  ('gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models', 'gemini-4-hydrogen', 'multimodal', 'Paid · Agentic OCR',
   'Fast, dependable Gemini 4 Flash-tier model built for agentic Telegram bots, coding, and structured receipt/invoice OCR. Requires your Gemini API key.',
   array['Chat', 'Vision', 'OCR', 'Coding', 'Agentic', 'Function Calling']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-10-15', date '2026-12-01', 112, true, '/chat/completions'),
  ('gemini-3-8-flash', 'Gemini 3.8 Flash', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models', 'gemini-3.8-flash', 'multimodal', 'Paid · Vision & OCR',
   'High-speed 1M-context Gemini 3.8 Flash workhorse for everyday Telegram bots, chart reading, and multimodal document OCR. Requires your Gemini API key.',
   array['Chat', 'Vision', 'OCR', 'Reasoning', 'Agentic', 'Function Calling']::text[], null, 1048576, 65536, array['Text', 'Image', 'Video', 'Audio']::text[], array['Text']::text[],
   false, false, false, true, 0.5, 2048, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-08-20', date '2026-12-01', 113, true, '/chat/completions'),
  ('gemini-3-6-flash', 'Gemini 3.6 Flash', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/models', 'gemini-3.6-flash', 'multimodal', 'Paid · Fast OCR',
   'Cost-efficient Gemini 3.6 Flash multimodal model optimized for high-volume bots, fast OCR text extraction, and image analysis. Requires your Gemini API key.',
   array['Chat', 'Vision', 'OCR', 'Agentic']::text[], null, 1048576, 65536, array['Text', 'Image', 'Audio']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-06-15', date '2026-12-01', 114, true, '/chat/completions'),
  ('gpt-6-2-astra', 'GPT-6.2 Astra', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-6.2-astra', 'multimodal', 'Paid · Frontier',
   'OpenAI''s most capable frontier model for deep reasoning, science, coding, and high-precision multimodal OCR across 1.05M context. Requires your OpenAI API key.',
   array['Reasoning', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Chat']::text[], null, 1050000, 100000, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, true, 0.4, 4096, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-11-10', date '2026-12-01', 115, true, '/chat/completions'),
  ('gpt-6-2-sol', 'GPT-6.2 Sol', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-6.2-sol', 'multimodal', 'Paid · Flagship',
   'OpenAI''s versatile GPT-6.2 workhorse balancing frontier intelligence, coding, tool use, and crisp image/document OCR. Requires your OpenAI API key.',
   array['Chat', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Reasoning']::text[], null, 1050000, 65536, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, true, 0.45, 4096, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-11-10', date '2026-12-01', 116, true, '/chat/completions'),
  ('gpt-6-1-terra', 'GPT-6.1 Terra', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-6.1-terra', 'multimodal', 'Paid · Vision & OCR',
   'Fast, efficient OpenAI GPT-6.1 model engineered for sharp visual reasoning, screen/document OCR, and agentic workflows. Requires your OpenAI API key.',
   array['Chat', 'Vision', 'OCR', 'Reasoning', 'Coding', 'Function Calling']::text[], null, 1050000, 65536, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.45, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-10-01', date '2026-12-01', 117, true, '/chat/completions'),
  ('gpt-6-luna', 'GPT-6 Luna', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-6-luna', 'multimodal', 'Paid · Fast OCR',
   'Ultra-fast, cost-efficient 1.05M-context OpenAI GPT-6 Luna model built for high-volume Telegram bots, structured extraction, and rapid OCR. Requires your OpenAI API key.',
   array['Chat', 'Vision', 'OCR', 'Coding', 'Function Calling']::text[], null, 1050000, 65536, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-09-15', date '2026-12-01', 118, true, '/chat/completions'),
  ('gpt-5-6-sol', 'GPT-5.6 Sol', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-5.6-sol', 'multimodal', 'Paid · Reasoning',
   'Proven GPT-5.6 flagship for complex reasoning, multi-step coding, agentic tasks, and accurate visual OCR across 1.05M context. Requires your OpenAI API key.',
   array['Reasoning', 'Coding', 'Vision', 'OCR', 'Agentic', 'Function Calling', 'Chat']::text[], null, 1050000, 65536, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, true, 0.45, 4096, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-06-10', date '2026-12-01', 119, true, '/chat/completions'),
  ('gpt-5-6-luna', 'GPT-5.6 Luna', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/models', 'gpt-5.6-luna', 'multimodal', 'Paid · Efficient',
   'Fast, low-cost GPT-5.6 Luna model tuned for high-volume chat, vision, and reliable OCR extraction. Requires your OpenAI API key.',
   array['Chat', 'Vision', 'OCR', 'Function Calling']::text[], null, 1050000, 32768, array['Text', 'Image']::text[], array['Text']::text[],
   false, false, false, false, 0.5, 2048, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-06-10', date '2026-12-01', 120, true, '/chat/completions'),
  ('gemini-nano-banana-2-1', 'Gemini Nano Banana 2.1', 'google', 'Google', 'google', 'https://ai.google.dev/gemini-api/docs/image-generation', 'gemini-nano-banana-2.1', 'image_generation', 'Paid · Image Studio',
   'Google''s latest Nano Banana 2.1 image engine with multi-image fusion (up to 14 reference photos), sharp thumbnail typography, and 1K-4K output. Requires your Gemini API key.',
   array['Image Generation', 'Image Editing', 'Reference Photo', 'Text Rendering']::text[], null, null, null, array['Text', 'Image']::text[], array['Image']::text[],
   false, false, false, false, 0, 256, 'Google Gemini API Terms', array['Google AI Studio']::text[], date '2026-09-20', date '2026-12-01', 121, true, '/models/gemini-nano-banana-2.1:generateContent'),
  ('gpt-image-2-6-sunburst', 'GPT Image 2.6 Sunburst', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/guides/image-generation', 'gpt-image-2.6-sunburst', 'image_generation', 'Paid · Image Pro',
   'OpenAI''s flagship GPT-Image-2.6 engine for high-fidelity YouTube thumbnails, product layouts, typography, and multi-turn photo editing. Requires your OpenAI API key.',
   array['Image Generation', 'Image Editing', 'Reference Photo', 'Text Rendering']::text[], null, null, null, array['Text', 'Image']::text[], array['Image']::text[],
   false, false, false, false, 0, 256, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-10-10', date '2026-12-01', 122, true, '/images/edits'),
  ('gpt-image-2-6-flare', 'GPT Image 2.6 Flare', 'openai', 'OpenAI', 'openai', 'https://platform.openai.com/docs/guides/image-generation', 'gpt-image-2.6-flare', 'image_generation', 'Paid · Fast Image',
   'OpenAI''s low-latency GPT-Image-2.6 variant built for fast creative iteration, social banners, and reference photo editing. Requires your OpenAI API key.',
   array['Image Generation', 'Image Editing', 'Reference Photo', 'Text Rendering']::text[], null, null, null, array['Text', 'Image']::text[], array['Image']::text[],
   false, false, false, false, 0, 256, 'OpenAI Terms of Use', array['OpenAI API']::text[], date '2026-10-10', date '2026-12-01', 123, true, '/images/edits')
on conflict (slug) do update set
  name = excluded.name,
  api_model_id = excluded.api_model_id,
  source_url = excluded.source_url,
  description = excluded.description,
  capabilities = excluded.capabilities,
  context_tokens = excluded.context_tokens,
  max_output_tokens = excluded.max_output_tokens,
  input_modalities = excluded.input_modalities,
  badge = excluded.badge,
  is_thinking = excluded.is_thinking,
  default_temperature = excluded.default_temperature,
  default_max_tokens = excluded.default_max_tokens,
  is_active = excluded.is_active,
  endpoint_path = excluded.endpoint_path,
  released_at = excluded.released_at,
  source_updated_at = excluded.source_updated_at,
  sort_order = excluded.sort_order;

-- Reassign any existing AI agents referencing deprecated paid models to their modern replacements.
update public.ai_agents a set model_id = (select id from public.ai_models where slug = 'gpt-6-2-sol')
where a.model_id in (select id from public.ai_models where slug in ('gpt-4o', 'gpt-4-1'));

update public.ai_agents a set model_id = (select id from public.ai_models where slug = 'gpt-6-luna')
where a.model_id in (select id from public.ai_models where slug in ('gpt-4-1-mini', 'o4-mini'));

update public.ai_agents a set model_id = (select id from public.ai_models where slug = 'gemini-3-8-flash')
where a.model_id in (select id from public.ai_models where slug = 'gemini-2-5-flash');

update public.ai_agents a set model_id = (select id from public.ai_models where slug = 'gemini-4-carbon')
where a.model_id in (select id from public.ai_models where slug = 'gemini-2-5-pro');

update public.ai_agents a set model_id = (select id from public.ai_models where slug = 'gemini-3-6-flash')
where a.model_id in (select id from public.ai_models where slug = 'gemini-2-5-flash-lite');

update public.ai_agents a set image_model_id = (select id from public.ai_models where slug = 'gpt-image-2-6-sunburst')
where a.image_model_id in (select id from public.ai_models where slug = 'gpt-image-1');

update public.ai_agents a set image_model_id = (select id from public.ai_models where slug = 'gemini-nano-banana-2-1')
where a.image_model_id in (select id from public.ai_models where slug = 'gemini-2-5-flash-image');

-- Remove all deprecated OpenAI GPT-4 / o4-mini / gpt-image-1 and Google Gemini 2.5 models from catalog.
delete from public.ai_models
where slug in (
  'gpt-4o',
  'gpt-4-1',
  'gpt-4-1-mini',
  'o4-mini',
  'gpt-image-1',
  'gemini-2-5-flash',
  'gemini-2-5-pro',
  'gemini-2-5-flash-lite',
  'gemini-2-5-flash-image'
);
