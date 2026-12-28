-- Run once in the same Supabase project as remote.json.
begin;
create schema koordo_social;
revoke all on schema koordo_social from public, anon, authenticated;

create table koordo_social.profiles (
  id uuid primary key references auth.users on delete cascade,
  handle text unique not null check (handle ~ '^[a-z0-9_]{3,24}$')
);
create table koordo_social.links (
  sender uuid not null references koordo_social.profiles on delete cascade,
  recipient uuid not null references koordo_social.profiles on delete cascade,
  accepted boolean not null default false,
  check (sender <> recipient)
);
create unique index one_link_per_pair on koordo_social.links
  (least(sender, recipient), greatest(sender, recipient));
create index on koordo_social.links(sender);
create index on koordo_social.links(recipient);
alter table koordo_social.profiles enable row level security;
alter table koordo_social.links enable row level security;

-- Only the caller's own links are returned. Handles are immutable.
create function public.koordo_friends(operation text, target text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  peer uuid;
  mine text;
  name_input text := lower(btrim(target));
  issue text;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select handle into mine from koordo_social.profiles where id = me;
  if operation = 'register' and mine is null then
    insert into koordo_social.profiles values (me, name_input)
      on conflict do nothing returning handle into mine;
    if mine is null then issue := 'taken'; end if;
  elsif operation <> 'list' and mine is not null then
    select id into peer from koordo_social.profiles where handle = name_input;
    case operation
      when 'invite' then
        if peer is null then issue := 'unknown';
        elsif peer = me then issue := 'self';
        else
          insert into koordo_social.links(sender, recipient) values (me, peer) on conflict do nothing;
          if not found then issue := 'exists'; end if;
        end if;
      when 'accept' then
        update koordo_social.links set accepted = true
          where sender = peer and recipient = me and not accepted;
      when 'cancel', 'decline', 'remove' then
        delete from koordo_social.links where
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
    from koordo_social.links l join koordo_social.profiles p
      on p.id = case when l.sender = me then l.recipient else l.sender end
    where me in (l.sender, l.recipient)
  ));
end;
$$;
revoke all on function public.koordo_friends(text,text) from public, anon;
grant execute on function public.koordo_friends(text,text) to authenticated;
commit;
