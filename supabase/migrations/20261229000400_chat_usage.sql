begin;
alter table public.chat_insights
  add column model text check (length(model) <= 80),
  add column effort text check (effort ~ '^[a-z]{1,12}$'),
  add column mode text check (mode in ('solo', 'team')),
  add column resumed boolean,
  add column start_ms int check (start_ms between 0 and 86400000),
  add column tokens_input bigint check (tokens_input between 0 and 1000000000000),
  add column tokens_read bigint check (tokens_read between 0 and 1000000000000),
  add column tokens_write bigint check (tokens_write between 0 and 1000000000000),
  add column tokens_output bigint check (tokens_output between 0 and 1000000000000);

-- Older apps do not send the new fields; those stay null.
create or replace function public.submit_diagnostics(owner_id uuid, events jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_array_length(events) > 50 then raise exception 'Batch too large'; end if;
  if not public.submit_integration_events(owner_id, coalesce(
    (select jsonb_agg(item) from jsonb_array_elements(events) item where not (item ? 'signals')), '[]'::jsonb
  )) then return false; end if;
  insert into public.chat_insights(user_id,id,version,service,agent,signals,steps,card,duration_ms,first_ms,
    model,effort,mode,resumed,start_ms,tokens_input,tokens_read,tokens_write,tokens_output)
  select owner_id,id,version,service,agent,signals,steps,card,duration_ms,first_ms,
    model,effort,mode,resumed,start_ms,tokens_input,tokens_read,tokens_write,tokens_output
  from jsonb_to_recordset(events) as e(id uuid,version text,service text,agent text,signals text[],steps int,card boolean,duration_ms int,first_ms int,
    model text,effort text,mode text,resumed boolean,start_ms int,tokens_input bigint,tokens_read bigint,tokens_write bigint,tokens_output bigint)
  where signals is not null
  on conflict do nothing;
  return true;
end;
$$;

-- Manual feedback has no agent and is not a run.
create function public.chat_usage_report()
returns table (version text, agent text, runs bigint, median_ms float8, p90_ms float8, start_ms float8,
  measured bigint, input float8, read float8, written float8, output float8, total float8, p90_total float8)
language sql stable security definer set search_path = '' as $$
  select c.version, c.agent, count(*),
    percentile_cont(0.5) within group (order by c.duration_ms),
    percentile_cont(0.9) within group (order by c.duration_ms),
    percentile_cont(0.5) within group (order by c.start_ms),
    count(c.total),
    percentile_cont(0.5) within group (order by c.tokens_input),
    percentile_cont(0.5) within group (order by c.tokens_read),
    percentile_cont(0.5) within group (order by c.tokens_write),
    percentile_cont(0.5) within group (order by c.tokens_output),
    percentile_cont(0.5) within group (order by c.total),
    percentile_cont(0.9) within group (order by c.total)
  from (select *, tokens_input + tokens_read + tokens_write + tokens_output as total from public.chat_insights) c
  where public.is_admin() and c.agent is not null and c.received_at >= now() - interval '7 days'
  group by c.version, c.agent
  order by string_to_array(c.version, '.')::int[] desc, count(*) desc
$$;
revoke all on function public.chat_usage_report() from public, anon;
grant execute on function public.chat_usage_report() to authenticated;
notify pgrst, 'reload schema';
commit;
