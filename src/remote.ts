// Praca zdalna online: ten komputer łączy się z Supabase i przez prywatny kanał pokazuje przeglądarce czat oraz przyjmuje
// z niej polecenia. Agenci dalej chodzą tutaj. Druga strona kanału jest w `relay.ts`.
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import { t } from './i18n.ts';
import { collector, split, type Part } from './wire.ts';

export type Remote = { config: boolean; email: string | null; share: boolean; state: 'off' | 'connecting' | 'online' | 'error'; error: string };

let status: Remote = { config: false, email: null, share: localStorage.getItem('remote') === '1', state: 'off', error: '' };
const listeners = new Set<() => void>();
const set = (patch: Partial<Remote>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
export const useRemote = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => status);

let client: SupabaseClient | undefined;
let channel: RealtimeChannel | undefined;
let source: (() => string) | undefined;
/** Kliknięcia z przeglądarki, które zmieniają stan okna. */
let act: (name: string, args: unknown[]) => void = () => {};
// te zostają tylko przy komputerze: same włączają i wyłączają dostęp zdalny albo otwierają tu okno
const HOST_ONLY = new Set(['load', 'lan_start', 'lan_stop', 'lan_open', 'lan_publish', 'lan_current', 'lan_reply', 'remote_config', 'pick_folder', 'card_show', 'card_open', 'card_close', 'set_theme']);
const join = collector();

/** Polecenie z przeglądarki (sieć lokalna albo Supabase): akcja okna albo to samo polecenie, co kliknięcie przy komputerze. */
async function serve(body: unknown): Promise<string> {
  try {
    const { cmd, args, act: name } = body as { cmd?: string; args?: Record<string, unknown>; act?: string };
    if (typeof name === 'string') {
      act(name, Array.isArray(args) ? args : []);
      return '{"value":null}';
    }
    if (typeof cmd !== 'string' || HOST_ONLY.has(cmd)) throw t('This works only on the computer.', 'To działa tylko na komputerze.', 'Esto solo funciona en el equipo.');
    return JSON.stringify({ value: (await invoke(cmd, args)) ?? null });
  } catch (error) {
    return JSON.stringify({ error: String(error) });
  }
}

// ponytail: dwa komputery z włączoną pracą zdalną na jednym koncie odpowiedzą oba; dodać wybór urządzenia
let timer: number | undefined;
/** Kiedy przeglądarka ostatnio dała znak życia; bez niej nic nie wysyłamy. */
let viewer = 0;
const WATCHING = 60_000;

const taken = new Set<string>();
/** Tylko świeże polecenie i tylko raz: stare albo powtórzone odpada. */
function fresh(m: { id?: unknown; ts?: unknown }): boolean {
  if (typeof m.id !== 'string' || typeof m.ts !== 'number' || Math.abs(Date.now() - m.ts) > WATCHING || taken.has(m.id)) return false;
  const id = m.id;
  taken.add(id);
  setTimeout(() => taken.delete(id), 2 * WATCHING);
  return true;
}

/** Co wysyłamy przeglądarce, gdy ktoś patrzy. */
export const setSource = (fn: () => string) => void (source = fn);

function publish() {
  if (status.state === 'online' && channel && source && Date.now() - viewer < WATCHING) void channel.send({ type: 'broadcast', event: 'snapshot', payload: JSON.parse(source()) });
}

/** Stan się zmienił: po sekundzie dostaje go ten, kto patrzy. */
export function changed() {
  clearTimeout(timer);
  timer = window.setTimeout(publish, 1000);
}

async function sync(session: Session | null) {
  if (channel) await client?.removeChannel(channel);
  channel = undefined;
  if (!client || !session || !status.share) return set({ state: 'off', error: '' });
  set({ state: 'connecting', error: '' });
  await client.realtime.setAuth(session.access_token);
  // prywatny kanał tylko dla tego konta; reguły w bazie wpuszczają wyłącznie właściciela
  channel = client.channel(`user:${session.user.id}`, { config: { private: true } });
  channel.on('broadcast', { event: 'hello' }, () => {
    viewer = Date.now();
    publish();
  });
  channel.on('broadcast', { event: 'req' }, ({ payload }) => {
    const part = payload as Part & { ts: number };
    if (!fresh({ id: `${part.id}:${part.i}`, ts: part.ts })) return;
    const whole = join(part);
    if (whole === undefined) return;
    void serve(JSON.parse(whole)).then(async (answer) => {
      const parts = split(answer);
      for (const [i, text] of parts.entries()) await channel?.send({ type: 'broadcast', event: 'ret', payload: { id: part.id, i, n: parts.length, part: text } });
    });
  });
  channel.subscribe((state, error) => {
    if (state === 'SUBSCRIBED') set({ state: 'online', error: '' });
    else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') set({ state: 'error', error: error?.message ?? state });
  });
}

/** Raz przy starcie: bez `remote.json` praca zdalna po prostu nie jest dostępna. */
let started = false;
export async function init(onAct: (name: string, args: unknown[]) => void) {
  act = onAct;
  if (started) return;
  started = true;
  // sieć lokalna: serwer w Rust pyta okno i czeka na odpowiedź
  await listen<{ id: number; body: unknown }>('remote-request', (e) => void serve(e.payload.body).then((body) => invoke('lan_reply', { id: e.payload.id, body })));
  const config = await invoke<{ url: string; anonKey: string } | null>('remote_config');
  if (!config) return;
  client = createClient(config.url, config.anonKey);
  set({ config: true });
  client.auth.onAuthStateChange((_event, session) => {
    set({ email: session?.user.email ?? null });
    void sync(session);
  });
}

export async function signIn(email: string, password: string) {
  const { error } = await client!.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
}

/** `true`, gdy konto od razu ma sesję; w przeciwnym razie trzeba potwierdzić e-mail. */
export async function signUp(email: string, password: string) {
  const { data, error } = await client!.auth.signUp({ email, password });
  if (error) throw new Error(error.message);
  return !!data.session;
}

export const signOut = () => client?.auth.signOut();

export function setShare(on: boolean) {
  localStorage.setItem('remote', on ? '1' : '0');
  set({ share: on });
  void client?.auth.getSession().then(({ data }) => sync(data.session));
}
