-- Portfolio AI / RAG: documents, chunks (pgvector), notes, stances, runs.

create extension if not exists vector;

create table if not exists ai_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  source_type text not null check (
    source_type in (
      'youtube',
      'psx_financials',
      'psx_announcement',
      'psx_report',
      'portfolio_snapshot',
      'user_note'
    )
  ),
  symbol text,
  title text,
  url text,
  external_id text,
  published_at timestamptz,
  checksum text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists ai_documents_user_external_uidx
  on ai_documents (user_id, source_type, external_id)
  where external_id is not null;

create index if not exists ai_documents_user_symbol_idx
  on ai_documents (user_id, symbol);

create table if not exists ai_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references ai_documents(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  content text not null,
  symbol_tags text[] not null default '{}',
  embedding vector(1536),
  embedding_model text,
  tstart numeric,
  tend numeric,
  section text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_chunks_document_idx on ai_chunks (document_id);
create index if not exists ai_chunks_user_idx on ai_chunks (user_id);
create index if not exists ai_chunks_symbol_tags_idx on ai_chunks using gin (symbol_tags);
create index if not exists ai_chunks_content_fts_idx on ai_chunks using gin (to_tsvector('english', content));

create table if not exists holding_ai_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  content text not null,
  source text not null default 'youtube_deepseek',
  document_id uuid references ai_documents(id) on delete set null,
  model text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists holding_ai_notes_user_symbol_idx
  on holding_ai_notes (user_id, symbol, created_at desc);

create table if not exists holding_ai_stances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  stance text not null check (stance in ('buy', 'hold', 'sell', 'watch')),
  confidence numeric(5, 2),
  validation text check (
    validation is null
    or validation in ('supported', 'partially_supported', 'contradicted', 'insufficient_filings')
  ),
  rationale text not null,
  channel_claims jsonb not null default '[]'::jsonb,
  filing_evidence jsonb not null default '[]'::jsonb,
  youtube_doc_ids uuid[] not null default '{}',
  filing_doc_ids uuid[] not null default '{}',
  model text,
  generated_at timestamptz not null default now(),
  unique (user_id, symbol)
);

create table if not exists ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null,
  status text not null check (status in ('running', 'success', 'error', 'skipped')),
  triggered_by text not null default 'manual',
  input jsonb not null default '{}'::jsonb,
  counts jsonb,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists ai_runs_user_started_idx on ai_runs (user_id, started_at desc);

alter table ai_documents enable row level security;
alter table ai_chunks enable row level security;
alter table holding_ai_notes enable row level security;
alter table holding_ai_stances enable row level security;
alter table ai_runs enable row level security;

create policy "users manage own ai_documents"
  on ai_documents for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own ai_chunks"
  on ai_chunks for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own holding_ai_notes"
  on holding_ai_notes for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own holding_ai_stances"
  on holding_ai_stances for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "users manage own ai_runs"
  on ai_runs for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Vector similarity search (embedding optional; falls back handled in app).
create or replace function match_ai_chunks(
  query_embedding vector(1536),
  match_user_id uuid,
  match_count int default 8,
  filter_symbols text[] default null
)
returns table (
  id uuid,
  document_id uuid,
  content text,
  symbol_tags text[],
  section text,
  similarity float,
  source_type text,
  title text,
  url text,
  published_at timestamptz
)
language sql
stable
as $$
  select
    c.id,
    c.document_id,
    c.content,
    c.symbol_tags,
    c.section,
    (1 - (c.embedding <=> query_embedding))::float as similarity,
    d.source_type,
    d.title,
    d.url,
    d.published_at
  from ai_chunks c
  join ai_documents d on d.id = c.document_id
  where c.user_id = match_user_id
    and c.embedding is not null
    and (
      filter_symbols is null
      or cardinality(filter_symbols) = 0
      or c.symbol_tags && filter_symbols
    )
  order by c.embedding <=> query_embedding
  limit greatest(match_count, 1);
$$;

grant execute on function match_ai_chunks(vector, uuid, int, text[]) to authenticated, service_role;
