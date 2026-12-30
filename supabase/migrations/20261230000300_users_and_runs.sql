-- One place for accounts, friends and agent work. The old tables stay untouched for rollback;
-- a later migration drops them. Released apps keep working: `testers`, `koordo_friends`,
-- `submit_*` and the reports keep their names and results.
begin;
lock table public.admins, public.tester_grants, koordo_social.profiles, koordo_social.links in share row exclusive mode;

-- Accounts ------------------------------------------------------------------

create table public.users (
  id uuid primary key references auth.users on delete cascade,
  handle text unique check (handle ~ '^[a-z0-9_]{3,24}$'),
  -- An admin can do everything a tester can. Change it only from the SQL editor or the dashboard.
  role text not null default 'user' check (role in ('user', 'tester', 'admin')),
  -- Set while the person shares the course of their work, including chat text.
  shares_work_since timestamptz,
  created_at timestamptz not null default now()
);

insert into public.users (id, handle, role, created_at)
select a.id, p.handle,
  case when exists (select from public.admins x where x.user_id = a.id) then 'admin'
       when exists (select from public.tester_grants x where x.user_id = a.id) then 'tester'
       else 'user' end,
  coalesce(a.created_at, now())
from auth.users a left join koordo_social.profiles p on p.id = a.id;

create function public.add_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
create trigger add_user after insert on auth.users for each row execute function public.add_user();

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.users where id = auth.uid() and role = 'admin');
$$;

-- Friends -------------------------------------------------------------------

create table public.friends (
  sender uuid not null references public.users on delete cascade,
  recipient uuid not null references public.users on delete cascade,
  -- NULL for invitations older than this table.
  invited_at timestamptz default now(),
  accepted boolean not null default false,
  accepted_at timestamptz,
  primary key (sender, recipient),
  check (sender <> recipient)
);
create unique index friends_one_per_pair on public.friends (least(sender, recipient), greatest(sender, recipient));
create index friends_recipient on public.friends (recipient);

insert into public.friends (sender, recipient, invited_at, accepted)
select sender, recipient, null, accepted from koordo_social.links;

-- Agent work ----------------------------------------------------------------

-- One task of one agent. Names of agents and models are not limited, so a new one needs no migration.
create table public.runs (
  id uuid primary key,
  user_id uuid not null references public.users on delete cascade,
  -- Random id kept on the computer; the project name and path are not sent.
  project_id uuid not null,
  agent text not null check (length(agent) <= 40),
  model text check (length(model) <= 80),
  effort text check (length(effort) <= 20),
  mode text check (length(mode) <= 20),
  version text check (length(version) <= 40),
  revision text check (length(revision) <= 40),
  os text check (length(os) <= 20),
  status text not null default 'running' check (status in ('running', 'done', 'failed', 'stopped')),
  started_at timestamptz not null,
  ended_at timestamptz,
  tokens_input bigint, tokens_read bigint, tokens_write bigint, tokens_output bigint,
  received_at timestamptz not null default now()
);
create index runs_user_started on public.runs (user_id, started_at desc);
create index runs_received on public.runs (received_at);

-- The timeline. `run_id` is empty for what happens between tasks, e.g. a queued order that waits.
create table public.run_events (
  id uuid primary key,
  user_id uuid not null references public.users on delete cascade,
  project_id uuid not null,
  run_id uuid references public.runs on delete cascade,
  at timestamptz not null,
  kind text not null check (length(kind) between 1 and 40),
  data jsonb not null default '{}' check (octet_length(data::text) <= 40000),
  received_at timestamptz not null default now()
);
create index run_events_run on public.run_events (run_id, at);
create index run_events_user_at on public.run_events (user_id, at desc);
create index run_events_received on public.run_events (received_at);

-- Turning sharing off deletes what was sent.
create function public.share_work(enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.users
    set shares_work_since = case when enabled then coalesce(shares_work_since, now()) end
    where id = auth.uid() and (not enabled or role in ('tester', 'admin'));
  if not found then return false; end if;
  if not enabled then
    delete from public.run_events where user_id = auth.uid();
    delete from public.runs where user_id = auth.uid();
  end if;
  return enabled;
end;
$$;

-- One bad row is counted and skipped; it never holds back the rest.
-- Returns NULL without permission or consent, so the app stops sending.
create function public.submit_work(runs jsonb, events jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  item jsonb;
  accepted int := 0;
  rejected int := 0;
begin
  -- The lock keeps a parallel `share_work(false)` from leaving rows behind.
  perform from public.users where id = me and role in ('tester', 'admin') and shares_work_since is not null for share;
  if not found then return null; end if;
  if jsonb_array_length(runs) > 50 or jsonb_array_length(events) > 200 then raise exception 'Batch too large'; end if;
  if (select count(*) from public.run_events e where e.user_id = me and e.received_at > now() - interval '1 day') > 50000 then
    raise exception 'Daily limit reached';
  end if;

  for item in select value from jsonb_array_elements(runs) loop
    begin
      insert into public.runs as r (id, user_id, project_id, agent, model, effort, mode, version, revision, os, status,
        started_at, ended_at, tokens_input, tokens_read, tokens_write, tokens_output)
      select x.id, me, x.project_id, x.agent, x.model, x.effort, x.mode, x.version, x.revision, x.os, coalesce(x.status, 'running'),
        x.started_at, x.ended_at, x.tokens_input, x.tokens_read, x.tokens_write, x.tokens_output
      from jsonb_populate_record(null::public.runs, item) x
      on conflict (id) do update set status = excluded.status, ended_at = excluded.ended_at,
        tokens_input = excluded.tokens_input, tokens_read = excluded.tokens_read,
        tokens_write = excluded.tokens_write, tokens_output = excluded.tokens_output
        where r.user_id = me;
      accepted := accepted + 1;
    exception when data_exception or integrity_constraint_violation then
      rejected := rejected + 1;
    end;
  end loop;

  for item in select value from jsonb_array_elements(events) loop
    begin
      insert into public.run_events (id, user_id, project_id, run_id, at, kind, data)
      select x.id, me, x.project_id, (select r.id from public.runs r where r.id = x.run_id and r.user_id = me), x.at, x.kind, coalesce(x.data, '{}')
      from jsonb_populate_record(null::public.run_events, item) x
      on conflict (id) do nothing;
      accepted := accepted + 1;
    exception when data_exception or integrity_constraint_violation then
      rejected := rejected + 1;
    end;
  end loop;
  return jsonb_build_object('accepted', accepted, 'rejected', rejected);
end;
$$;

-- Losing the role deletes the diagnostic data, old and new.
create function public.clear_former_tester() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.shares_work_since := null;
  delete from public.run_events where user_id = old.id;
  delete from public.runs where user_id = old.id;
  delete from public.integration_events where user_id = old.id;
  delete from public.chat_insights where user_id = old.id;
  return new;
end;
$$;
create trigger clear_former_tester before update of role on public.users for each row
  when (old.role <> 'user' and new.role = 'user') execute function public.clear_former_tester();

-- Access --------------------------------------------------------------------

alter table public.users enable row level security;
alter table public.friends enable row level security;
alter table public.runs enable row level security;
alter table public.run_events enable row level security;
revoke all on public.users, public.friends, public.runs, public.run_events from public, anon, authenticated;
grant select on public.users, public.runs, public.run_events to authenticated;
create policy own_or_admin on public.users for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy own_or_admin on public.runs for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy own_or_admin on public.run_events for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

revoke all on function public.add_user(), public.clear_former_tester() from public, anon, authenticated;
revoke all on function public.share_work(boolean), public.submit_work(jsonb, jsonb) from public, anon;
grant execute on function public.share_work(boolean), public.submit_work(jsonb, jsonb) to authenticated;

select cron.schedule('runs-cleanup', '23 * * * *',
  $$delete from public.run_events where received_at < now() - interval '14 days';
    delete from public.runs where received_at < now() - interval '14 days'$$);

-- Existing names on the new tables ------------------------------------------

create or replace view public.testers with (security_invoker = true) as
  select id as user_id from public.users where id = (select auth.uid()) and role in ('tester', 'admin');

create or replace function public.koordo_friends(operation text, target text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  peer uuid;
  mine text;
  name_input text := lower(btrim(target));
  issue text;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select handle into mine from public.users where id = me;
  if operation = 'register' and mine is null then
    begin
      update public.users set handle = name_input where id = me returning handle into mine;
    exception when unique_violation then
      issue := 'taken';
    end;
  elsif operation <> 'list' and mine is not null then
    select id into peer from public.users where handle = name_input;
    case operation
      when 'invite' then
        if peer is null then issue := 'unknown';
        elsif peer = me then issue := 'self';
        else
          insert into public.friends (sender, recipient) values (me, peer) on conflict do nothing;
          if not found then issue := 'exists'; end if;
        end if;
      when 'accept' then
        update public.friends set accepted = true, accepted_at = now()
          where sender = peer and recipient = me and not accepted;
      when 'cancel', 'decline', 'remove' then
        delete from public.friends where
          (operation = 'cancel' and sender = me and recipient = peer and not accepted)
          or (operation = 'decline' and sender = peer and recipient = me and not accepted)
          or (operation = 'remove' and accepted and
            ((sender = me and recipient = peer) or (sender = peer and recipient = me)));
      else raise exception 'Invalid operation';
    end case;
  end if;
  return jsonb_build_object('handle', mine, 'issue', issue, 'links', (
    select coalesce(jsonb_agg(jsonb_build_object('handle', p.handle, 'state',
      case when l.accepted then 'friend' when l.sender = me then 'sent' else 'received' end)
      order by l.accepted, l.sender = me, p.handle), '[]'::jsonb)
    from public.friends l join public.users p
      on p.id = case when l.sender = me then l.recipient else l.sender end
    where me in (l.sender, l.recipient)
  ));
end;
$$;

-- These functions carried their own copy of the role check. Only that part changes.
do $$
declare
  change record;
  before text;
  after text;
begin
  for change in select * from (values
    ('public.admin_stats(integer)', 'not exists (select 1 from public.admins where user_id = auth.uid())', 'not public.is_admin()'),
    ('public.admin_users()', 'not exists (select 1 from public.admins where user_id = auth.uid())', 'not public.is_admin()'),
    ('public.tester_failures()', 'join public.tester_grants using(user_id)', 'join public.users u on u.id = f.user_id'),
    ('public.tester_failures()', 'not exists (select from public.admins a where a.user_id = f.user_id)', 'u.role = ''tester''')
  ) as c(name, old, new) loop
    before := pg_get_functiondef(change.name::regprocedure);
    after := replace(before, change.old, change.new);
    if after = before then raise exception '% has an unexpected body', change.name; end if;
    execute after;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
commit;
