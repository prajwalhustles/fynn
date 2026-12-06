create table if not exists public.notes (
  id text primary key,
  semester integer not null check (semester between 1 and 8),
  subject_code text not null,
  subject_name text not null,
  title text not null,
  description text not null default '',
  file_name text not null,
  storage_path text not null,
  file_size_bytes integer not null,
  likes_count integer not null default 0,
  created_at text not null default to_char(timezone('utc', now()), 'YYYY-MM-DD HH24:MI:SS'),
  status text not null default 'approved' check (status in ('pending', 'approved'))
);

create table if not exists public.note_likes (
  note_id text not null references public.notes(id) on delete cascade,
  client_token text not null,
  created_at text not null default to_char(timezone('utc', now()), 'YYYY-MM-DD HH24:MI:SS'),
  primary key (note_id, client_token)
);

create table if not exists public.app_settings (
  key text primary key,
  value text not null
);

create index if not exists idx_notes_semester on public.notes (semester);
create index if not exists idx_notes_subject on public.notes (semester, subject_code);
create index if not exists idx_notes_created on public.notes (created_at desc);
create index if not exists idx_notes_status on public.notes (status);

insert into public.app_settings (key, value)
values ('upload_mode', 'open')
on conflict (key) do nothing;

alter table public.notes enable row level security;
alter table public.note_likes enable row level security;
alter table public.app_settings enable row level security;

revoke all on public.notes, public.note_likes, public.app_settings from anon, authenticated;
grant all on public.notes, public.note_likes, public.app_settings to service_role;

drop policy if exists "FYN server-only notes" on public.notes;
create policy "FYN server-only notes"
on public.notes as restrictive
for all
to anon, authenticated
using (false)
with check (false);

drop policy if exists "FYN server-only likes" on public.note_likes;
create policy "FYN server-only likes"
on public.note_likes as restrictive
for all
to anon, authenticated
using (false)
with check (false);

drop policy if exists "FYN server-only settings" on public.app_settings;
create policy "FYN server-only settings"
on public.app_settings as restrictive
for all
to anon, authenticated
using (false)
with check (false);

create or replace function public.toggle_note_like(p_note_id text, p_client_token text)
returns table (liked boolean, likes_count integer)
language plpgsql
as $$
declare
  current_count integer;
begin
  select n.likes_count into current_count
  from public.notes as n
  where n.id = p_note_id and n.status = 'approved'
  for update;

  if not found then
    return;
  end if;

  if exists (
    select 1 from public.note_likes
    where note_id = p_note_id and client_token = p_client_token
  ) then
    delete from public.note_likes
    where note_id = p_note_id and client_token = p_client_token;
    update public.notes as n
    set likes_count = greatest(0, n.likes_count - 1)
    where n.id = p_note_id
    returning n.likes_count into likes_count;
    liked := false;
  else
    insert into public.note_likes (note_id, client_token)
    values (p_note_id, p_client_token);
    update public.notes as n
    set likes_count = n.likes_count + 1
    where n.id = p_note_id
    returning n.likes_count into likes_count;
    liked := true;
  end if;

  return next;
end;
$$;

create or replace function public.search_notes(
  p_query text,
  p_semester_filter integer,
  p_client_token text,
  p_limit integer
)
returns table (
  id text,
  semester integer,
  subject_code text,
  subject_name text,
  title text,
  description text,
  file_name text,
  storage_path text,
  file_size_bytes integer,
  likes_count integer,
  status text,
  created_at text,
  liked_by_me boolean
)
language plpgsql
as $$
declare
  search_terms text[];
  first_pattern text;
begin
  select coalesce(array_agg(term), array[]::text[])
  into search_terms
  from (
    select split.term
    from regexp_split_to_table(trim(coalesce(p_query, '')), '\s+')
      with ordinality as split(term, position)
    where split.term <> ''
    order by split.position
    limit 8
  ) as terms;

  if cardinality(search_terms) = 0 then
    return query
      select n.id, n.semester, n.subject_code, n.subject_name, n.title,
        n.description, n.file_name, n.storage_path, n.file_size_bytes,
        n.likes_count, n.status, n.created_at,
        exists (
          select 1 from public.note_likes as l
          where l.note_id = n.id and l.client_token = p_client_token
        )
      from public.notes as n
      where n.status = 'approved'
        and (p_semester_filter is null or n.semester = p_semester_filter)
      order by
        case when p_semester_filter is null then 0 else n.likes_count end desc,
        n.created_at desc
      limit greatest(0, p_limit);
    return;
  end if;

  first_pattern := '%' || replace(replace(replace(search_terms[1], E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';

  return query
    select n.id, n.semester, n.subject_code, n.subject_name, n.title,
      n.description, n.file_name, n.storage_path, n.file_size_bytes,
      n.likes_count, n.status, n.created_at,
      exists (
        select 1 from public.note_likes as l
        where l.note_id = n.id and l.client_token = p_client_token
      )
    from public.notes as n
    where n.status = 'approved'
      and (p_semester_filter is null or n.semester = p_semester_filter)
      and not exists (
        select 1
        from unnest(search_terms) as terms(term)
        where not (
          n.title ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
          or n.description ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
          or n.subject_code ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
          or n.subject_name ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
          or ('sem ' || n.semester::text) ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
          or ('semester ' || n.semester::text) ilike '%' || replace(replace(replace(term, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%' escape '\'
        )
      )
    order by
      case
        when n.title ilike first_pattern escape '\' then 2
        when n.subject_code ilike first_pattern escape '\' then 1
        else 0
      end desc,
      n.likes_count desc,
      n.created_at desc
    limit greatest(0, p_limit);
end;
$$;

create or replace function public.semester_note_counts()
returns table (semester integer, total bigint)
language sql
stable
as $$
  select n.semester, count(*)
  from public.notes as n
  where n.status = 'approved'
  group by n.semester;
$$;

create or replace function public.subject_note_counts(p_semester integer)
returns table (code text, total bigint)
language sql
stable
as $$
  select upper(n.subject_code), count(*)
  from public.notes as n
  where n.status = 'approved' and n.semester = p_semester
  group by upper(n.subject_code);
$$;

revoke all on function public.toggle_note_like(text, text) from public, anon, authenticated;
revoke all on function public.search_notes(text, integer, text, integer) from public, anon, authenticated;
revoke all on function public.semester_note_counts() from public, anon, authenticated;
revoke all on function public.subject_note_counts(integer) from public, anon, authenticated;
grant execute on function public.toggle_note_like(text, text) to service_role;
grant execute on function public.search_notes(text, integer, text, integer) to service_role;
grant execute on function public.semester_note_counts() to service_role;
grant execute on function public.subject_note_counts(integer) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fynn-pdfs', 'fynn-pdfs', false, 20971520, array['application/pdf'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "FYN server storage access" on storage.objects;
create policy "FYN server storage access"
on storage.objects
for all
to service_role
using (bucket_id = 'fynn-pdfs')
with check (bucket_id = 'fynn-pdfs');

drop policy if exists "FYN deny direct PDF access" on storage.objects;
create policy "FYN deny direct PDF access"
on storage.objects as restrictive
for all
to anon, authenticated
using (bucket_id <> 'fynn-pdfs')
with check (bucket_id <> 'fynn-pdfs');
