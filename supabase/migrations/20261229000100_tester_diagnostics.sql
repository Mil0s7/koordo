begin;
create table public.testers (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.testers enable row level security;
revoke all on public.testers from public, anon, authenticated;
grant select on public.testers to authenticated;
create policy own_tester on public.testers for select to authenticated using (user_id = (select auth.uid()));

create table public.integration_events (
  user_id uuid not null references public.testers on delete cascade,
  id uuid not null,
  received_at timestamptz not null default now(),
  version text not null check (version ~ '^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$'),
  os text not null check (os in ('windows','mac','linux','other')),
  operation text not null check (operation in (
    'github',
    'gitlab',
    'vercel',
    'cloudflare',
    'mcp_servers',
    'blender_status',
    'blender_connect',
    'blender_open',
    'roblox_status',
    'roblox_open',
    'agent_login',
    'account_name',
    'account_switch',
    'cloud_status',
    'cloud_mcp',
    'cloud_login',
    'cloud_deploy',
    'vercel_site',
    'vercel_refresh',
    'sentry',
    'sentry_status',
    'sentry_projects',
    'sentry_domains',
    'sentry_allow',
    'sentry_choose',
    'sentry_login',
    'sentry_create',
    'sentry_wired',
    'cloud_env_names',
    'cloud_secret_names',
    'cloud_send_secrets',
    'host_secret_names',
    'host_send_secrets',
    'cloud_wait_build',
    'sentry_issues',
    'sentry_trace',
    'vercel_login',
    'vercel_deploy',
    'vercel_connect',
    'vercel_logged_in',
    'railway',
    'railway_status',
    'railway_install',
    'railway_login',
    'railway_deploy',
    'netlify',
    'netlify_status',
    'netlify_login',
    'netlify_deploy',
    'netlify_auto',
    'netlify_connect',
    'supabase_status',
    'supabase_linked',
    'supabase_login_start',
    'supabase_login_code',
    'supabase_connect',
    'supabase_create',
    'smtp_status',
    'smtp_domains',
    'smtp_domain',
    'smtp_domain_add',
    'smtp_domain_verify',
    'smtp_enable',
    'social_status',
    'social_enable',
    'social_github',
    'social_google',
    'resend_status',
    'stripe_status',
    'magic_status',
    'magic_email',
    'neon_status',
    'oauth_connect',
    'oauth_disconnect',
    'oauth_status',
    'oauth_login_start',
    'oauth_login_wait'
  )),
  result text not null check (result in ('ok','empty','auth','permission','timeout','network','limit','error')),
  duration_ms int not null check (duration_ms between 0 and 86400000),
  rendered boolean,
  primary key(user_id,id)
);
create index integration_events_received on public.integration_events(received_at);
alter table public.integration_events enable row level security;
revoke all on public.integration_events from public, anon, authenticated;

create function public.submit_integration_events(owner_id uuid, events jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if owner_id is distinct from auth.uid() or not exists
    (select 1 from public.testers where user_id = auth.uid()) then
    return false;
  end if;
  if jsonb_array_length(events) > 50 then raise exception 'Batch too large'; end if;
  insert into public.integration_events(user_id,id,version,os,operation,result,duration_ms,rendered)
  select owner_id,id,version,os,operation,result,duration_ms,rendered
  from jsonb_to_recordset(events) as e(id uuid,version text,os text,operation text,result text,duration_ms int,rendered boolean)
  on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.submit_integration_events(uuid,jsonb) from public, anon;
grant execute on function public.submit_integration_events(uuid,jsonb) to authenticated;
select cron.schedule('integration-events-cleanup','17 * * * *',
  $$delete from public.integration_events where received_at < now() - interval '14 days'$$);
commit;
