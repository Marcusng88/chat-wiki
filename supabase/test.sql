-- Disposable local database with stub auth.users(id uuid) and storage.buckets only.
begin;
do $$
declare
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  first_doc uuid := gen_random_uuid();
  other_doc uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  probe vector(1536) := array_fill(1::real, array[1536])::vector;
begin
  if not exists (select from storage.buckets where id = 'documents' and public = false) then
    raise exception 'Missing private bucket';
  end if;
  if exists (
    select from pg_class where oid in ('public.documents'::regclass, 'public.chunks'::regclass,
      'public.conflicts'::regclass, 'public.conflict_documents'::regclass)
    and (not relrowsecurity or has_table_privilege('anon', oid, 'SELECT')
      or has_table_privilege('authenticated', oid, 'INSERT'))
  ) then raise exception 'Unexpected direct table access'; end if;
  insert into auth.users values (alice), (bob);
  insert into documents (id,user_id,title,file_type,storage_path) values
    (first_doc,alice,'Example','txt',alice::text), (other_doc,bob,'Other','txt',bob::text);
  insert into chunks(document_id,chunk_index,content,embedding,embedding_model)
    values (first_doc,0,'A single fact',probe,'fixture');
  if (select count(*) from chunks where embedding <=> probe < 0.00001) <> 1 then
    raise exception 'Vector search failed';
  end if;
  insert into conflicts(id,user_id,conflict_type,detail) values (review,alice,'duplicate','Check sources');
  insert into conflict_documents(conflict_id,document_id) values (review,first_doc);
  begin
    insert into conflict_documents(conflict_id,document_id) values (review,other_doc);
    raise exception 'Foreign document accepted';
  exception when foreign_key_violation then null;
  end;
  begin
    update conflicts set preferred_document_id = other_doc where id = review;
    raise exception 'Foreign preference accepted';
  exception when foreign_key_violation then null;
  end;
  delete from auth.users where id = alice;
  if exists (select from chunks where document_id = first_doc)
    or exists (select from conflict_documents where conflict_id = review)
    or not exists (select from documents where id = other_doc) then
    raise exception 'Unexpected cascade';
  end if;
end $$;
rollback;
