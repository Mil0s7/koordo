-- Praca zdalna: każdy ma prywatny kanał "user:<id konta>", do którego wolno tylko jemu.
-- Uruchom raz w bazie projektu Supabase, którego używa remote.json.
drop policy if exists "remote: read own channel" on realtime.messages;
drop policy if exists "remote: write own channel" on realtime.messages;

create policy "remote: read own channel" on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast' and realtime.topic() = 'user:' || (select auth.uid())::text);

create policy "remote: write own channel" on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'broadcast' and realtime.topic() = 'user:' || (select auth.uid())::text);
