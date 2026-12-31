begin;
create table public.instagram_connections (
  owner_id uuid not null references auth.users(id) on delete cascade,
  project_id uuid not null,
  instagram_id text not null,
  username text not null,
  encrypted_token text not null,
  expires_at timestamptz not null,
  primary key (owner_id, project_id)
);
alter table public.instagram_connections enable row level security;
revoke all on public.instagram_connections from public, anon, authenticated;
grant select, insert, update, delete on public.instagram_connections to service_role;
commit;
