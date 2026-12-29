begin;
create table public.chat_insights (
  user_id uuid not null references auth.users on delete cascade,
  id uuid not null,
  received_at timestamptz not null default now(),
  version text not null check (version ~ '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$'),
  service text not null check (service in ('general', 'cloud', 'vercel', 'netlify', 'sentry', 'railway', 'resend', 'stripe', 'magic', 'neon', 'supabase', 'gitlab', 'github', 'roblox', 'blender', 'gcloud', 'oauth')),
  agent text check (agent in ('claude', 'codex', 'opencode', 'agy', 'qwen', 'cursor', 'ollama', 'llamacpp')),
  signals text[] not null check (signals <@ array['repeat', 'next_step', 'negative', 'feature_request', 'manual_steps', 'commands', 'long_answer', 'no_card', 'no_activity', 'slow_start', 'no_answer', 'agent_error', 'interrupted', 'terminal', 'feedback_steps', 'feedback_card', 'feedback_confusing', 'feedback_missing', 'feedback_slow'] and cardinality(signals) <= 20),
  steps smallint not null check (steps between 0 and 99),
  card boolean,
  duration_ms int not null check (duration_ms between 0 and 86400000),
  first_ms int check (first_ms between 0 and duration_ms),
  primary key(user_id,id)
);
create index chat_insights_received on public.chat_insights(received_at);
alter table public.chat_insights enable row level security;
revoke all on public.chat_insights from public, anon, authenticated;

-- Validate the caller once for both parts of the batch and commit them atomically.
create function public.submit_diagnostics(owner_id uuid, events jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_array_length(events) > 50 then raise exception 'Batch too large'; end if;
  if not public.submit_integration_events(owner_id, coalesce(
    (select jsonb_agg(item) from jsonb_array_elements(events) item where not (item ? 'signals')), '[]'::jsonb
  )) then return false; end if;
  insert into public.chat_insights(user_id,id,version,service,agent,signals,steps,card,duration_ms,first_ms)
  select owner_id,id,version,service,agent,signals,steps,card,duration_ms,first_ms
  from jsonb_to_recordset(events) as e(id uuid,version text,service text,agent text,signals text[],steps int,card boolean,duration_ms int,first_ms int)
  where signals is not null
  on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.submit_diagnostics(uuid,jsonb) from public, anon;
grant execute on function public.submit_diagnostics(uuid,jsonb) to authenticated;

create or replace function public.clear_revoked_diagnostics() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.tester_grants where user_id = old.user_id)
    and not exists (select from public.admins where user_id = old.user_id) then
    delete from public.integration_events where user_id = old.user_id;
    delete from public.chat_insights where user_id = old.user_id;
  end if;
  return null;
end;
$$;

create function public.chat_insights_report()
returns table (version text, service text, signal text, hits bigint, runs bigint)
language sql stable security definer set search_path = '' as $$
  with recent as (
    select c.version, c.service, c.signals, c.agent from public.chat_insights c
    where public.is_admin() and c.received_at >= now() - interval '7 days'
  ), totals as (
    select version, service, count(agent) as runs from recent group by version, service
  )
  select t.version, t.service, s.signal, count(*) as hits, t.runs
  from recent r join totals t using(version, service)
  cross join lateral unnest(r.signals) as s(signal)
  group by t.version, t.service, s.signal, t.runs
  order by hits desc, t.service, s.signal, t.version
$$;
revoke all on function public.chat_insights_report() from public, anon;
grant execute on function public.chat_insights_report() to authenticated;
select cron.schedule('chat-insights-cleanup','19 * * * *',
  $$delete from public.chat_insights where received_at < now() - interval '14 days'$$);
notify pgrst, 'reload schema';
commit;
