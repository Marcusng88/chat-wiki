-- Fresh, dedicated Chat-Wiki Supabase project only. Safe to repeat on this schema.
begin;
set local search_path = public, extensions, pg_catalog;

-- Refuse an unrelated application's tables (including QuizBit's documents table).
do $$
declare
  relation regclass;
  name text;
begin
  foreach name in array array['documents','chunks','conflicts','conflict_documents'] loop
    relation := to_regclass('public.' || name);
    if relation is not null and obj_description(relation, 'pg_class') is distinct from 'chat-wiki:v1' then
      raise exception 'Existing % table. Use a fresh project or reconcile the schema manually.', name;
    end if;
  end loop;
  if exists (select 1 from storage.buckets where id = 'documents' and public) then
    raise exception 'Refusing to use a public documents bucket';
  end if;
end $$;

create extension if not exists vector;

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  file_type text not null,
  storage_path text not null unique,
  status text not null default 'uploaded',
  summary text,
  wiki_page text,
  topics text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  scanned_at timestamptz,
  unique (id, user_id)
);

create table if not exists public.chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  chunk_index integer not null check (chunk_index >= 0),
  content text not null,
  page_ref text,
  embedding vector(1536) not null,
  embedding_model text not null,
  unique (document_id, chunk_index)
);

create table if not exists public.conflicts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conflict_type text not null check (conflict_type in ('duplicate','outdated','contradictory')),
  status text not null default 'flagged',
  detail text not null,
  preferred_document_id uuid,
  resolution_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (preferred_document_id, user_id) references public.documents(id, user_id) on delete cascade
);

create table if not exists public.conflict_documents (
  conflict_id uuid not null,
  document_id uuid not null,
  user_id uuid not null,
  primary key (conflict_id, document_id),
  foreign key (conflict_id, user_id) references public.conflicts(id, user_id) on delete cascade,
  foreign key (document_id, user_id) references public.documents(id, user_id) on delete cascade
);

-- The API inserts only the two IDs. Derive the owner from the conflict and
-- let the second foreign key reject any cross-account document.
create or replace function public.chat_wiki_set_conflict_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  select user_id into strict new.user_id from public.conflicts where id = new.conflict_id;
  return new;
end $$;
revoke all on function public.chat_wiki_set_conflict_owner() from public, anon, authenticated;
create or replace trigger set_conflict_owner
  before insert or update on public.conflict_documents
  for each row execute function public.chat_wiki_set_conflict_owner();

comment on table public.documents is 'chat-wiki:v1';
comment on table public.chunks is 'chat-wiki:v1';
comment on table public.conflicts is 'chat-wiki:v1';
comment on table public.conflict_documents is 'chat-wiki:v1';

create index if not exists documents_by_owner on public.documents(user_id, created_at);
create index if not exists conflicts_by_owner on public.conflicts(user_id, status);
create index if not exists conflicts_by_document on public.conflict_documents(document_id);
create index if not exists chunks_by_vector on public.chunks using hnsw (embedding vector_cosine_ops);

-- FastAPI owns all database operations. Browser clients use signed uploads
-- and the authenticated API, never direct table reads or writes.
alter table public.documents enable row level security;
alter table public.chunks enable row level security;
alter table public.conflicts enable row level security;
alter table public.conflict_documents enable row level security;
revoke all on public.documents, public.chunks, public.conflicts, public.conflict_documents
  from public, anon, authenticated;

insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
on conflict (id) do nothing;
commit;
