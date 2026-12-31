-- Chat between accepted friends and who is online. Clients never touch the tables: both functions
-- check the caller. Released apps keep working: `koordo_friends` only returns more fields.
begin;

alter table public.users
  -- Last sign of life from the desktop app; older than 150 seconds means offline.
  add column seen_at timestamptz,
  -- Do not disturb: friends see this person as offline.
  add column hidden boolean not null default false;

create table public.messages (
  id bigint generated always as identity primary key,
  sender uuid not null references public.users on delete cascade,
  recipient uuid not null references public.users on delete cascade,
  text text not null check (length(text) between 1 and 2000),
  sent_at timestamptz not null default now(),
  read_at timestamptz,
  check (sender <> recipient)
);
create index messages_pair on public.messages (least(sender, recipient), greatest(sender, recipient), id desc);
create index messages_unread on public.messages (recipient, sender) where read_at is null;
create index messages_sender on public.messages (sender, sent_at);
alter table public.messages enable row level security;
revoke all on public.messages from public, anon, authenticated;

-- "Something changed, ask again" on the private channel of one account. It never carries content.
create function public.ping(person uuid) returns void
language sql security definer set search_path = '' as $$
  select realtime.send('{}'::jsonb, 'changed', 'inbox:' || person, true);
$$;
create function public.ping_friends(person uuid) returns void
language sql security definer set search_path = '' as $$
  select public.ping(case when sender = person then recipient else sender end)
  from public.friends where accepted and person in (sender, recipient);
$$;
revoke all on function public.ping(uuid), public.ping_friends(uuid) from public, anon, authenticated;
create policy "friends: read own inbox" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and realtime.topic() = 'inbox:' || (select auth.uid())::text);

create or replace function public.koordo_friends(operation text, target text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  peer uuid;
  mine text;
  name_input text := lower(btrim(target));
  issue text;
  fresh boolean;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select handle, coalesce(seen_at > now() - interval '150 seconds', false) into mine, fresh from public.users where id = me;
  if operation = 'register' and mine is null then
    begin
      update public.users set handle = name_input where id = me returning handle into mine;
    exception when unique_violation then
      issue := 'taken';
    end;
  elsif operation in ('here', 'bye', 'hide', 'show') then
    -- Presence. Friends are told only when something they can see has changed.
    update public.users set
      seen_at = case when operation = 'bye' then null else now() end,
      hidden = case operation when 'hide' then true when 'show' then false else hidden end
      where id = me;
    if operation <> 'here' or not fresh then perform public.ping_friends(me); end if;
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
    if issue is null and peer is not null then perform public.ping(peer); end if;
  end if;
  return jsonb_build_object('handle', mine, 'issue', issue,
    'hidden', (select hidden from public.users where id = me), 'links', (
    select coalesce(jsonb_agg(jsonb_build_object('handle', p.handle, 'state',
      case when l.accepted then 'friend' when l.sender = me then 'sent' else 'received' end,
      -- only an accepted friend learns whether someone is here
      'online', l.accepted and not p.hidden and coalesce(p.seen_at > now() - interval '150 seconds', false),
      'unread', (select count(*) from public.messages m
        where l.accepted and m.recipient = me and m.sender = p.id and m.read_at is null))
      order by l.accepted, l.sender = me, p.handle), '[]'::jsonb)
    from public.friends l join public.users p
      on p.id = case when l.sender = me then l.recipient else l.sender end
    where me in (l.sender, l.recipient)
  ));
end;
$$;

-- The last 100 messages with a friend, marked as read. With `body` it sends one first.
create function public.koordo_chat(target text, body text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  peer uuid;
begin
  if me is null then raise exception 'Sign in required'; end if;
  select u.id into peer from public.users u join public.friends f
    on f.accepted and ((f.sender = me and f.recipient = u.id) or (f.sender = u.id and f.recipient = me))
    where u.handle = lower(btrim(target));
  if peer is null then raise exception 'Not a friend'; end if;
  if body is not null then
    if (select count(*) from public.messages where sender = me and sent_at > now() - interval '1 minute') >= 30 then
      raise exception 'Too many messages';
    end if;
    insert into public.messages (sender, recipient, text) values (me, peer, btrim(body));
    perform public.ping(peer);
  end if;
  update public.messages set read_at = now() where recipient = me and sender = peer and read_at is null;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'mine', sender = me, 'text', text, 'at', sent_at) order by id), '[]'::jsonb)
    from (select * from public.messages
      where least(sender, recipient) = least(me, peer) and greatest(sender, recipient) = greatest(me, peer)
      order by id desc limit 100) last);
end;
$$;
revoke all on function public.koordo_chat(text, text) from public, anon;
grant execute on function public.koordo_chat(text, text) to authenticated;
commit;
