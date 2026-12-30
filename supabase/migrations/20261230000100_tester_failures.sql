begin;
alter table public.integration_events
  drop constraint integration_events_result_check,
  add constraint integration_events_result_check check (result in (
    'ok','empty','auth','permission','timeout','network','limit','error',
    'session_busy','model','service','cli','build_config','github_link'));
alter table public.chat_insights
  drop constraint chat_insights_signals_check,
  add constraint chat_insights_signals_check check (signals <@ array[
    'repeat','next_step','negative','feature_request','manual_steps','commands','long_answer','no_card',
    'no_activity','slow_start','no_answer','agent_error','interrupted','terminal',
    'feedback_steps','feedback_card','feedback_confusing','feedback_missing','feedback_slow',
    'cause_session_busy','cause_model','cause_limit','cause_auth','cause_permission',
    'cause_timeout','cause_network','cause_service','cause_cli'] and cardinality(signals) <= 20);

-- NULL hides the report from non-admins. An empty array means no incidents.
create function public.tester_failures() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_admin() is not true then return null; end if;
  return (
    with failures as (
      select user_id, version, operation, result as reason, received_at
      from public.integration_events
      where received_at >= now() - interval '14 days' and result not in ('ok','empty')
      union all
      select user_id, version, 'agent_' || agent,
        coalesce((select substr(s,7) from unnest(signals) s where left(s,6) = 'cause_' limit 1), 'error'), received_at
      from public.chat_insights
      where received_at >= now() - interval '14 days' and 'agent_error' = any(signals) and agent is not null
    ), grouped as (
      select version, operation, reason, count(*) as hits, count(distinct user_id) as testers, max(received_at) as latest
      from failures f join public.tester_grants using(user_id)
      where not exists (select from public.admins a where a.user_id = f.user_id)
      group by version, operation, reason
    )
    select coalesce(jsonb_agg(g order by latest desc, operation, reason, version), '[]'::jsonb) from grouped g
  );
end;
$$;
revoke all on function public.tester_failures() from public, anon;
grant execute on function public.tester_failures() to authenticated;
commit;
