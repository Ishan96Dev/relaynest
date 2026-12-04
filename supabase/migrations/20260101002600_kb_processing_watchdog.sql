-- Knowledge Base: track when a document last changed so documents whose background scrape was killed mid-way
-- (Cloudflare Workers end `waitUntil` work ~30 s after the response) can be closed instead of sitting on
-- "Processing" forever. The app sweeps `status = 'processing'` rows with a stale `updated_at` every minute.

alter table public.kb_documents
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists kb_documents_updated on public.kb_documents;
create trigger kb_documents_updated before update on public.kb_documents
  for each row execute function public.set_updated_at();

create index if not exists kb_documents_processing_idx
  on public.kb_documents (updated_at)
  where status = 'processing';
