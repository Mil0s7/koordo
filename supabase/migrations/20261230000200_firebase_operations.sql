-- One unknown name rejects the whole batch, so this list must cover `operations` in src/diagnostics.ts.
begin;
alter table public.integration_events
  drop constraint integration_events_operation_check,
  add constraint integration_events_operation_check check (operation in (
    'github', 'gitlab', 'vercel', 'cloudflare', 'mcp_servers', 'blender_status', 'blender_connect',
    'blender_open', 'roblox_status', 'roblox_open', 'agent_login', 'account_name', 'account_switch',
    'cloud_status', 'cloud_mcp', 'cloud_login', 'cloud_deploy', 'vercel_site', 'vercel_refresh', 'sentry',
    'sentry_status', 'sentry_projects', 'sentry_domains', 'sentry_allow', 'sentry_choose', 'sentry_login',
    'sentry_create', 'sentry_wired', 'cloud_env_names', 'cloud_secret_names', 'cloud_send_secrets',
    'host_secret_names', 'host_send_secrets', 'cloud_wait_build', 'sentry_issues', 'sentry_trace',
    'vercel_login', 'vercel_deploy', 'vercel_connect', 'vercel_logged_in', 'railway', 'railway_status',
    'railway_install', 'railway_login', 'railway_deploy', 'netlify', 'netlify_status', 'netlify_login',
    'netlify_deploy', 'netlify_auto', 'netlify_connect', 'supabase_status', 'supabase_linked',
    'supabase_login_start', 'supabase_login_code', 'supabase_connect', 'supabase_create', 'smtp_status',
    'smtp_domains', 'smtp_domain', 'smtp_domain_add', 'smtp_domain_verify', 'smtp_enable', 'social_status',
    'social_enable', 'social_github', 'social_google', 'resend_status', 'stripe_status', 'magic_status',
    'magic_email', 'neon_status', 'firebase_status', 'firebase_login', 'firebase_projects', 'firebase_select',
    'firebase_create', 'firebase_setup', 'firebase_prepare', 'oauth_connect', 'oauth_disconnect',
    'oauth_status', 'oauth_login_start', 'oauth_login_wait'));
commit;
