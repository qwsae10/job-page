-- Job page: tables, private-link checks, and the functions the page may call.
-- The tables live in a schema the web API does not expose. The page can only
-- reach them through the public.jp_* functions, and each of those needs the
-- person's private key and only ever touches that person's rows.

create schema if not exists job_page;
revoke all on schema job_page from public;

create table job_page.people (
  id uuid primary key default gen_random_uuid(),
  display_name text not null,
  key_hash text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  last_checked_at timestamptz,
  last_search_at timestamptz
);

create table job_page.answers (
  person_id uuid primary key references job_page.people on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);

create table job_page.materials (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  kind text not null check (kind in ('cv','profile','cover_letter','other')),
  body text not null check (length(body) <= 60000),
  source text not null default 'person' check (source in ('person','suggestion','claude')),
  note text,
  created_at timestamptz not null default now()
);
create index on job_page.materials (person_id, kind, id desc);

create table job_page.files (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  kind text not null check (kind in ('cv','cover_letter','other')),
  name text not null check (length(name) <= 200),
  mime text not null check (length(mime) <= 120),
  data text not null check (length(data) <= 5600000),
  created_at timestamptz not null default now()
);
create index on job_page.files (person_id);

create table job_page.jobs (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  title text not null,
  company text not null default '',
  location text not null default '',
  city text not null default '' check (length(city) <= 60),
  area text not null default '' check (length(area) <= 80), -- which of the person's cities it counts for, or Remote
  fit text not null default '' check (fit in ('','strong','good','stretch')),
  pay text not null default '',
  url text not null default '' check (url = '' or url ~* '^https?://'),
  url_key text,
  name_key text not null,
  description text not null default '' check (length(description) <= 20000),
  why text not null default '',
  concern text not null default '',
  source text not null default 'claude' check (source in ('claude','person')),
  posted_on date,
  checked_open_at timestamptz,
  status text not null default 'new'
    check (status in ('new','saved','applied','interview','closed','dismissed')),
  status_at timestamptz not null default now(),
  started_on date,
  applied_on date,
  note text not null default '' check (length(note) <= 4000),
  added_at timestamptz not null default now()
);
create unique index on job_page.jobs (person_id, url_key) where url_key is not null;
create index on job_page.jobs (person_id, name_key);

-- A request for tailored documents, one per job. "request" is what to change.
create table job_page.kits (
  job_id bigint primary key references job_page.jobs on delete cascade,
  person_id uuid not null references job_page.people on delete cascade,
  status text not null default 'asked' check (status in ('asked','ready','stuck')),
  request text not null default '' check (length(request) <= 2000),
  verdict text not null default '',
  notes text not null default '',
  asked_at timestamptz not null default now(),
  ready_at timestamptz
);
create index on job_page.kits (person_id);

-- The files in a job's folder. Every save is a new row, so old drafts are kept.
create table job_page.docs (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  job_id bigint not null references job_page.jobs on delete cascade,
  kind text not null check (kind in ('resume','cover_letter','form_answers')),
  body text not null check (length(body) <= 60000),
  source text not null default 'person' check (source in ('person','claude')),
  note text,
  created_at timestamptz not null default now()
);
create index on job_page.docs (job_id, kind, id desc);
create index on job_page.docs (person_id);

create table job_page.workshop (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  topic text not null default 'cv' check (topic in ('cv','profile','ask')),
  author text not null check (author in ('claude','person')),
  kind text not null default 'message' check (kind in ('question','message')),
  reply_to bigint references job_page.workshop on delete cascade,
  body text not null check (length(body) <= 8000),
  handled boolean not null default false, -- true once Claude has read a person's message
  created_at timestamptz not null default now()
);
create index on job_page.workshop (person_id, id);

create table job_page.suggestions (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  target text not null default 'cv' check (target in ('cv','profile')),
  before text not null default '',
  after text not null,
  reason text not null default '',
  status text not null default 'open' check (status in ('open','accepted','rejected')),
  final text,
  applied boolean not null default false,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on job_page.suggestions (person_id, status);

-- What each weekly search really covered, so the page can show it.
-- sources: [{"name": "Indeed", "looked_at": 40, "added": 4, "problem": ""}]
create table job_page.searches (
  id bigint generated always as identity primary key,
  person_id uuid not null references job_page.people on delete cascade,
  ran_at timestamptz not null default now(),
  sources jsonb not null check (jsonb_typeof(sources) = 'array')
);
create index on job_page.searches (person_id, id desc);

alter table job_page.searches enable row level security;
alter table job_page.people enable row level security;
alter table job_page.answers enable row level security;
alter table job_page.materials enable row level security;
alter table job_page.files enable row level security;
alter table job_page.jobs enable row level security;
alter table job_page.kits enable row level security;
alter table job_page.docs enable row level security;
alter table job_page.workshop enable row level security;
alter table job_page.suggestions enable row level security;

-- ---------- helpers ----------

create function job_page.hash_key(p_key text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
$$;

create function job_page.person_for(p_key text) returns uuid
language plpgsql stable set search_path = '' as $$
declare v uuid;
begin
  if p_key is null or length(p_key) < 32 or length(p_key) > 200 then
    raise exception 'link_not_valid' using errcode = '28000';
  end if;
  select id into v from job_page.people
   where key_hash = job_page.hash_key(p_key) and active;
  if v is null then
    raise exception 'link_not_valid' using errcode = '28000';
  end if;
  return v;
end $$;

-- Same posting, different tracking tags: drop the tags so it counts once.
create function job_page.url_key(p_url text) returns text
language plpgsql immutable set search_path = '' as $$
declare v text; base text; q text; kept text;
begin
  v := regexp_replace(coalesce(trim(p_url), ''), '#.*$', '');
  if v = '' then return null; end if;
  base := lower(regexp_replace(regexp_replace(split_part(v, '?', 1), '^https?://(www\.)?', '', 'i'), '/+$', ''));
  q := case when position('?' in v) > 0 then substr(v, position('?' in v) + 1) else '' end;
  select string_agg(part, '&' order by part) into kept
    from unnest(string_to_array(q, '&')) part
   where part <> '' and part !~* '^(utm_[a-z]+|ref|refid|referrer|source|src|gh_src|lever-source|trk|trackingid|gclid|fbclid|from|tk)=';
  return base || coalesce('?' || kept, '');
end $$;

create function job_page.name_key(p_company text, p_title text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(lower(coalesce(p_company, '')), '[^a-z0-9]+', '', 'g') || '|' ||
         regexp_replace(lower(coalesce(p_title, '')), '[^a-z0-9]+', '', 'g')
$$;

-- "Applied on" uses Central time, so an evening tap is not dated tomorrow.
create function job_page.today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'America/Chicago')::date $$;

-- ---------- what the page can call ----------

create function public.jp_load(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  update job_page.people set last_seen_at = now() where id = v;
  return jsonb_build_object(
    'person', (select jsonb_build_object('name', display_name, 'last_checked_at', last_checked_at,
                 'last_search_at', last_search_at) from job_page.people where id = v),
    'answers', (select jsonb_build_object('answers', answers, 'finished_at', finished_at, 'updated_at', updated_at)
                 from job_page.answers where person_id = v),
    'materials', (select coalesce(jsonb_object_agg(kind, m), '{}'::jsonb) from (
        select distinct on (kind) kind, jsonb_build_object('id', id, 'body', body, 'source', source,
               'note', note, 'created_at', created_at) m
          from job_page.materials where person_id = v order by kind, id desc) x),
    'versions', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'source', source,
               'note', note, 'created_at', created_at) order by id desc), '[]'::jsonb)
          from job_page.materials where person_id = v),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'name', name,
               'created_at', created_at) order by id desc), '[]'::jsonb)
          from job_page.files where person_id = v),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'title', j.title, 'company', j.company,
               'location', j.location, 'city', j.city, 'area', j.area, 'fit', j.fit, 'pay', j.pay, 'url', j.url, 'description', j.description, 'why', j.why, 'concern', j.concern,
               'source', j.source, 'posted_on', j.posted_on, 'checked_open_at', j.checked_open_at,
               'status', j.status, 'status_at', j.status_at, 'started_on', j.started_on, 'applied_on', j.applied_on, 'note', j.note,
               'added_at', j.added_at) order by j.id), '[]'::jsonb)
          from job_page.jobs j where j.person_id = v
           and (j.status <> 'new' or j.added_at > now() - interval '60 days')),
    'kits', (select coalesce(jsonb_agg(jsonb_build_object('job_id', job_id, 'status', status, 'request', request,
               'verdict', verdict, 'notes', notes, 'asked_at', asked_at, 'ready_at', ready_at)), '[]'::jsonb)
          from job_page.kits where person_id = v),
    'docs', (select coalesce(jsonb_agg(d), '[]'::jsonb) from (
        select distinct on (job_id, kind) jsonb_build_object('id', id, 'job_id', job_id, 'kind', kind, 'body', body,
               'source', source, 'note', note, 'created_at', created_at) d
          from job_page.docs where person_id = v order by job_id, kind, id desc) x),
    'drafts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'job_id', job_id, 'kind', kind, 'source', source,
               'note', note, 'created_at', created_at) order by id desc), '[]'::jsonb)
          from job_page.docs where person_id = v),
    'workshop', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'topic', topic, 'author', author, 'kind', kind,
               'reply_to', reply_to, 'body', body, 'handled', handled, 'created_at', created_at) order by id), '[]'::jsonb)
          from (select * from job_page.workshop where person_id = v order by id desc limit 300) w),
    'suggestions', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'target', target, 'before', before, 'after', after,
               'reason', reason, 'status', status, 'final', final, 'applied', applied) order by id), '[]'::jsonb)
          from job_page.suggestions where person_id = v and (status = 'open' or not applied and status = 'accepted'))
  );
end $$;

create function public.jp_save_answers(p_key text, p_answers jsonb, p_finished boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.answers;
begin
  if jsonb_typeof(p_answers) <> 'object' or length(p_answers::text) > 40000 then
    raise exception 'answers_too_long' using errcode = '22023';
  end if;
  insert into job_page.answers as a (person_id, answers, finished_at)
  values (v, p_answers, case when p_finished then now() end)
  on conflict (person_id) do update
    set answers = excluded.answers, updated_at = now(),
        finished_at = coalesce(a.finished_at, excluded.finished_at)
  returning * into r;
  return jsonb_build_object('finished_at', r.finished_at, 'updated_at', r.updated_at);
end $$;

create function public.jp_save_material(p_key text, p_kind text, p_body text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.materials;
begin
  if (select count(*) from job_page.materials where person_id = v) >= 500 then
    raise exception 'too_many_versions' using errcode = '22023';
  end if;
  insert into job_page.materials (person_id, kind, body, note)
  values (v, p_kind, p_body, left(p_note, 200)) returning * into r;
  return jsonb_build_object('id', r.id, 'created_at', r.created_at);
end $$;

create function public.jp_get_version(p_key text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  return (select jsonb_build_object('id', id, 'kind', kind, 'body', body, 'created_at', created_at)
            from job_page.materials where id = p_id and person_id = v);
end $$;

create function public.jp_save_file(p_key text, p_kind text, p_name text, p_mime text, p_data text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); n bigint;
begin
  if (select count(*) from job_page.files where person_id = v) >= 20 then
    raise exception 'too_many_files' using errcode = '22023';
  end if;
  insert into job_page.files (person_id, kind, name, mime, data)
  values (v, p_kind, p_name, p_mime, p_data) returning id into n;
  return jsonb_build_object('id', n);
end $$;

create function public.jp_get_file(p_key text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  return (select jsonb_build_object('name', name, 'mime', mime, 'data', data)
            from job_page.files where id = p_id and person_id = v);
end $$;

create function public.jp_delete_file(p_key text, p_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  delete from job_page.files where id = p_id and person_id = v;
  return found;
end $$;

create function public.jp_set_status(p_key text, p_job bigint, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.jobs;
begin
  update job_page.jobs
     set status = p_status, status_at = now(),
         applied_on = case when p_status in ('new','saved','dismissed') then null
                           when p_status = 'applied' then coalesce(applied_on, job_page.today())
                           else applied_on end
   where id = p_job and person_id = v returning * into r;
  if r.id is null then raise exception 'job_not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('status', r.status, 'status_at', r.status_at, 'applied_on', r.applied_on);
end $$;

create function public.jp_set_note(p_key text, p_job bigint, p_note text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  update job_page.jobs set note = coalesce(p_note, '') where id = p_job and person_id = v;
  return found;
end $$;

create function public.jp_add_job(p_key text, p_title text, p_company text, p_url text, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); n bigint; u text := trim(coalesce(p_url, ''));
begin
  if (select count(*) from job_page.jobs where person_id = v) >= 5000 then
    raise exception 'too_many_jobs' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_title, ''))) = 0 or length(p_title) > 300 or length(p_company) > 300 or length(u) > 2000 then
    raise exception 'job_needs_title' using errcode = '22023';
  end if;
  select id into n from job_page.jobs where person_id = v and url_key = job_page.url_key(u);
  if n is not null then
    update job_page.jobs set status = p_status, status_at = now(),
           applied_on = case when p_status = 'applied' then coalesce(applied_on, job_page.today()) else applied_on end
     where id = n and (p_status = 'applied' or status in ('new','dismissed'));
  else
    insert into job_page.jobs (person_id, title, company, url, url_key, name_key, source, status, applied_on)
    values (v, trim(p_title), trim(coalesce(p_company, '')), u, job_page.url_key(u),
            job_page.name_key(p_company, p_title), 'person', p_status,
            case when p_status = 'applied' then job_page.today() end)
    returning id into n;
  end if;
  return jsonb_build_object('id', n);
end $$;

-- Paste the ad text when Claude could not open the posting.
create function public.jp_set_ad(p_key text, p_job bigint, p_text text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  update job_page.jobs set description = coalesce(p_text, '') where id = p_job and person_id = v;
  return found;
end $$;

create function public.jp_ask_kit(p_key text, p_job bigint, p_request text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.kits;
begin
  if not exists (select 1 from job_page.jobs where id = p_job and person_id = v) then
    raise exception 'job_not_found' using errcode = 'P0002';
  end if;
  if (select count(*) from job_page.kits where person_id = v and asked_at > now() - interval '1 day') >= 15 then
    raise exception 'too_many_kits_today' using errcode = '22023';
  end if;
  insert into job_page.kits (job_id, person_id, request) values (p_job, v, coalesce(trim(p_request), ''))
  on conflict (job_id) do update set status = 'asked', asked_at = now(), request = excluded.request
  returning * into r;
  return jsonb_build_object('status', r.status, 'request', r.request, 'asked_at', r.asked_at);
end $$;

-- Starting a job gives it a dated folder and moves it to the to-do list.
create function public.jp_start(p_key text, p_job bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.jobs;
begin
  update job_page.jobs
     set started_on = coalesce(started_on, job_page.today()),
         status_at = case when status in ('new','dismissed') then now() else status_at end,
         status = case when status in ('new','dismissed') then 'saved' else status end
   where id = p_job and person_id = v returning * into r;
  if r.id is null then raise exception 'job_not_found' using errcode = 'P0002'; end if;
  return jsonb_build_object('status', r.status, 'status_at', r.status_at, 'started_on', r.started_on);
end $$;

create function public.jp_save_doc(p_key text, p_job bigint, p_kind text, p_body text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.docs;
begin
  if not exists (select 1 from job_page.jobs where id = p_job and person_id = v) then
    raise exception 'job_not_found' using errcode = 'P0002';
  end if;
  if (select count(*) from job_page.docs where person_id = v) >= 3000 then
    raise exception 'too_many_versions' using errcode = '22023';
  end if;
  insert into job_page.docs (person_id, job_id, kind, body, note)
  values (v, p_job, p_kind, p_body, left(p_note, 200)) returning * into r;
  return jsonb_build_object('id', r.id, 'created_at', r.created_at);
end $$;

create function public.jp_get_doc(p_key text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  return (select jsonb_build_object('id', id, 'job_id', job_id, 'kind', kind, 'body', body, 'created_at', created_at)
            from job_page.docs where id = p_id and person_id = v);
end $$;

create function public.jp_say(p_key text, p_body text, p_topic text default 'ask', p_reply_to bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); r job_page.workshop; t text := coalesce(p_topic, 'ask');
begin
  if p_reply_to is not null then
    select topic into t from job_page.workshop where id = p_reply_to and person_id = v and author = 'claude';
    if t is null then raise exception 'question_not_found' using errcode = 'P0002'; end if;
  end if;
  if (select count(*) from job_page.workshop where person_id = v and author = 'person'
        and created_at > now() - interval '1 day') >= 100 then
    raise exception 'too_many_messages_today' using errcode = '22023';
  end if;
  insert into job_page.workshop (person_id, topic, author, body, reply_to) values (v, t, 'person', p_body, p_reply_to)
  returning * into r;
  return jsonb_build_object('id', r.id, 'topic', r.topic, 'created_at', r.created_at);
end $$;

-- Accepting an edit changes the master CV or the search profile right away when the old wording is
-- found exactly once. Otherwise it waits for Claude's next check.
create function public.jp_decide(p_key text, p_id bigint, p_accept boolean, p_text text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key); s job_page.suggestions; cv text; t text; done boolean := false; n bigint;
begin
  select * into s from job_page.suggestions where id = p_id and person_id = v and status = 'open' for update;
  if s.id is null then raise exception 'suggestion_not_found' using errcode = 'P0002'; end if;
  t := coalesce(nullif(trim(p_text), ''), s.after);
  if p_accept then
    select body into cv from job_page.materials where person_id = v and kind = s.target order by id desc limit 1;
    if s.before <> '' and cv is not null
       and (length(cv) - length(replace(cv, s.before, ''))) = length(s.before) then
      insert into job_page.materials (person_id, kind, body, source, note)
      values (v, s.target, replace(cv, s.before, t), 'suggestion', 'Accepted an edit') returning id into n;
      done := true;
    end if;
  end if;
  update job_page.suggestions
     set status = case when p_accept then 'accepted' else 'rejected' end,
         final = case when p_accept then t end, applied = done, decided_at = now()
   where id = s.id;
  return jsonb_build_object('applied', done, 'version_id', n);
end $$;

create function public.jp_last_search(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v uuid := job_page.person_for(p_key);
begin
  return (select jsonb_build_object('ran_at', ran_at, 'sources', sources)
            from job_page.searches where person_id = v order by id desc limit 1);
end $$;

-- ---------- what Claude's checks use (never reachable from the page) ----------

create function job_page.add_person(p_name text, p_key text) returns uuid
language sql set search_path = '' as $$
  insert into job_page.people (display_name, key_hash) values (p_name, job_page.hash_key(p_key)) returning id
$$;

create view job_page.inbox as
select p.id as person_id, p.display_name,
  (a.finished_at is not null and p.last_search_at is null) as needs_first_search,
  (a.finished_at is not null and not exists
    (select 1 from job_page.materials m where m.person_id = p.id and m.kind = 'profile')) as profile_not_started,
  (exists (select 1 from job_page.materials m where m.person_id = p.id and m.kind = 'cv')
    and not exists (select 1 from job_page.workshop w where w.person_id = p.id and w.author = 'claude' and w.topic = 'cv')
    and not exists (select 1 from job_page.suggestions s where s.person_id = p.id and s.target = 'cv')) as cv_not_started,
  (select coalesce(jsonb_agg(jsonb_build_object('job_id', k.job_id, 'request', k.request) order by k.asked_at), '[]'::jsonb)
     from job_page.kits k where k.person_id = p.id and k.status = 'asked') as kits_asked,
  (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'topic', w.topic, 'reply_to', w.reply_to, 'body', w.body) order by w.id), '[]'::jsonb)
     from job_page.workshop w where w.person_id = p.id and w.author = 'person' and not w.handled) as new_messages,
  (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'target', s.target, 'before', s.before, 'final', s.final)), '[]'::jsonb)
     from job_page.suggestions s where s.person_id = p.id and s.status = 'accepted' and not s.applied) as edits_to_apply
from job_page.people p left join job_page.answers a on a.person_id = p.id
where p.active;

-- Adds a list of jobs. Skips any posting this person has already been shown, and refuses any outside their cities.
create function job_page.add_jobs(p_person uuid, p_jobs jsonb) returns table (title text, company text, result text)
language plpgsql set search_path = '' as $$
declare j jsonb; k text; nk text; ans jsonb; spot text;
begin
  select a.answers into ans from job_page.answers a where a.person_id = p_person;
  for j in select * from jsonb_array_elements(p_jobs) loop
    title := j->>'title'; company := coalesce(j->>'company', '');
    k := job_page.url_key(j->>'url'); nk := job_page.name_key(company, title);
    -- The person's own spelling of the city, or null when the job is not in one they listed.
    spot := case when lower(trim(j->>'area')) = 'remote'
      then (select 'Remote' where jsonb_typeof(ans->'place') = 'array' and ans->'place' ? 'Remote')
      else (select c from jsonb_array_elements_text(case when jsonb_typeof(ans->'cities') = 'array' then ans->'cities' else '[]'::jsonb end) c
             where lower(trim(c)) = lower(trim(j->>'area')) limit 1) end;
    if spot is null then
      result := 'refused: outside their cities';
    elsif exists (select 1 from job_page.jobs x where x.person_id = p_person
                and (x.url_key = k or (x.name_key = nk and x.added_at > now() - interval '120 days'))) then
      result := 'skipped: seen before';
    else
      insert into job_page.jobs (person_id, title, company, location, city, area, fit, pay, url, url_key, name_key, description, why, concern, posted_on, checked_open_at)
      values (p_person, title, company, coalesce(j->>'location',''), left(coalesce(j->>'city',''), 60), left(spot, 80), coalesce(j->>'fit',''), coalesce(j->>'pay',''), j->>'url', k, nk,
              left(coalesce(j->>'description',''), 20000), coalesce(j->>'why',''), coalesce(j->>'concern',''), nullif(j->>'posted_on','')::date, now());
      result := 'added';
    end if;
    return next;
  end loop;
  update job_page.people set last_search_at = now(), last_checked_at = now() where id = p_person;
end $$;

-- Saves only the documents that are in p_kit, each as a new draft.
create function job_page.finish_kit(p_job bigint, p_kit jsonb) returns text
language plpgsql set search_path = '' as $$
declare v uuid; k text; st text := coalesce(p_kit->>'status', 'ready');
begin
  select person_id into v from job_page.kits where job_id = p_job;
  if v is null then raise exception 'kit_not_found'; end if;
  foreach k in array array['resume','cover_letter','form_answers'] loop
    if coalesce(trim(p_kit->>k), '') <> '' then
      insert into job_page.docs (person_id, job_id, kind, body, source, note)
      values (v, p_job, k, p_kit->>k, 'claude', left(p_kit->>'draft_note', 200));
    end if;
  end loop;
  update job_page.kits
     set status = st, verdict = coalesce(p_kit->>'verdict', verdict), notes = coalesce(p_kit->>'notes', notes), ready_at = now()
   where job_id = p_job;
  return st;
end $$;

-- One job's folder: the ad, the request and the newest draft of each document.
create function job_page.job_brief(p_job bigint) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(j) - 'url_key' - 'name_key'
    || jsonb_build_object('kit', (select to_jsonb(k) from job_page.kits k where k.job_id = j.id),
         'docs', (select jsonb_object_agg(kind, d) from (
            select distinct on (kind) kind, jsonb_build_object('body', body, 'source', source, 'created_at', created_at) d
              from job_page.docs where job_id = j.id order by kind, id desc) x))
  from job_page.jobs j where j.id = p_job
$$;

-- Everything Claude needs about one person, without the uploaded files.
create function job_page.brief(p_person uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'name', p.display_name,
    'answers', (select answers from job_page.answers where person_id = p.id),
    'materials', (select jsonb_object_agg(kind, body) from (
        select distinct on (kind) kind, body from job_page.materials where person_id = p.id order by kind, id desc) m),
    'workshop', (select jsonb_agg(jsonb_build_object('id', id, 'topic', topic, 'author', author, 'kind', kind, 'reply_to', reply_to, 'body', body) order by id)
       from (select * from job_page.workshop where person_id = p.id order by id desc limit 120) w),
    'open_suggestions', (select jsonb_agg(jsonb_build_object('id', id, 'target', target, 'before', before, 'after', after)) from job_page.suggestions
       where person_id = p.id and status = 'open'),
    'rejected_suggestions', (select jsonb_agg(jsonb_build_object('target', target, 'after', after)) from (select * from job_page.suggestions
       where person_id = p.id and status = 'rejected' order by id desc limit 30) r),
    'jobs_so_far', (select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'company', company, 'status', status, 'note', nullif(note, '')) order by id)
       from (select * from job_page.jobs where person_id = p.id order by id desc limit 150) j))
  from job_page.people p where p.id = p_person
$$;

-- ---------- who may call what ----------

revoke all on all tables in schema job_page from public;
revoke all on all functions in schema job_page from public;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'jp\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;
