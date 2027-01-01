begin;
create table public.meta_connections (
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  link_id uuid not null default gen_random_uuid(),
  page_id text not null,
  page_name text not null,
  instagram_id text,
  username text,
  encrypted_token text not null,
  expires_at timestamptz not null,
  agents boolean not null default false,
  grant_id uuid not null default gen_random_uuid(),
  draft jsonb,
  primary key (owner_id, project_id)
);
alter table public.meta_connections enable row level security;
revoke all on public.meta_connections from public, anon, authenticated;
grant select, insert, update, delete on public.meta_connections to service_role;
commit;
