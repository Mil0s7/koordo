// Praca zdalna online: ten komputer łączy się z Supabase i przez prywatny kanał pokazuje przeglądarce czat oraz przyjmuje
// z niej polecenia. Agenci dalej chodzą tutaj. Druga strona kanału jest w `relay.ts`.
import { allowed, channelSpec, protectedStorage } from './remotePolicy.ts';
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import { explain, linkedGithub, withGithub, type Linked } from './githubLogin.ts';
import { t } from './i18n.ts';
import { collector, split, type Part } from './wire.ts';

/** `github`: czy serwer kont ma włączone logowanie przez GitHub; `linked`: GitHub połączony z tym kontem. */
export type Remote = { github: boolean; linked: Linked; config: boolean; email: string | null; share: boolean; state: 'off' | 'connecting' | 'online' | 'error'; error: string };

let status: Remote = { github: false, linked: null, config: false, email: null, share: localStorage.getItem('remote') === '1', state: 'off', error: '' };
const listeners = new Set<() => void>();
const set = (patch: Partial<Remote>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
export const useRemote = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => status);

let client: SupabaseClient | undefined;
let server: { url: string; anonKey: string } | undefined;
let channel: RealtimeChannel | undefined;
let source: (() => string) | undefined;
/** Kliknięcia z przeglądarki, które zmieniają stan okna. */
let act: (name: string, args: unknown[]) => void = () => {};
let isOpen: (folder: string) => boolean = () => false;
let generation = 0;

/** Polecenie z przeglądarki (sieć lokalna albo Supabase): akcja okna albo to samo polecenie, co kliknięcie przy komputerze. */
async function serve(body: unknown): Promise<string> {
  try {
    if (!allowed(body, isOpen)) throw t('This works only on the computer.', 'To działa tylko na komputerze.', 'Esto solo funciona en el equipo.');
    const { cmd, args, act: name } = body as { cmd?: string; args?: Record<string, unknown>; act?: string };
    if (typeof name === 'string') {
      act(name, Array.isArray(args) ? args : []);
      return '{"value":null}';
    }
    if (typeof cmd !== 'string') throw t('This works only on the computer.', 'To działa tylko na komputerze.', 'Esto solo funciona en el equipo.');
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
  const id = ++generation;
  const previous = channel;
  channel = undefined;
  viewer = 0;
  if (previous) await client?.removeChannel(previous);
  if (id !== generation) return;
  if (!client || !session || !status.share) return set({ state: 'off', error: '' });
  set({ state: 'connecting', error: '' });
  await client.realtime.setAuth(session.access_token);
  // prywatny kanał tylko dla tego konta; reguły w bazie wpuszczają wyłącznie właściciela
  if (id !== generation || !status.share) return;
  const current = client.channel(...channelSpec(session.user.id));
  channel = current;
  const join = collector();
  const active = () => channel === current && status.share && generation === id;
  channel.on('broadcast', { event: 'hello' }, () => {
    if (!active()) return;
    viewer = Date.now();
    publish();
  });
  channel.on('broadcast', { event: 'req' }, ({ payload }) => {
    if (!active() || !payload) return;
    const part = payload as Part & { ts: number };
    if (!fresh({ id: `${part.id}:${part.i}`, ts: part.ts })) return;
    const whole = join(part);
    if (whole === undefined) return;
    let request: unknown;
    try { request = JSON.parse(whole); } catch { return; }
    void serve(request).then(async (answer) => {
      const parts = split(answer);
      for (const [i, text] of parts.entries()) if (active()) await current.send({ type: 'broadcast', event: 'ret', payload: { id: part.id, i, n: parts.length, part: text } });
    });
  });
  channel.subscribe((state, error) => {
    if (!active()) return;
    if (state === 'SUBSCRIBED') set({ state: 'online', error: '' });
    else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') set({ state: 'error', error: error?.message ?? state });
  });
}

/** Raz przy starcie: bez `remote.json` praca zdalna po prostu nie jest dostępna. */
let started = false;
export async function init(onAct: (name: string, args: unknown[]) => void, open: (folder: string) => boolean) {
  act = onAct;
  isOpen = open;
  if (started) return;
  started = true;
  // sieć lokalna: serwer w Rust pyta okno i czeka na odpowiedź
  await listen<{ id: number; body: unknown }>('remote-request', (e) => void serve(e.payload.body).then((body) => invoke('lan_reply', { id: e.payload.id, body })));
  const config = await invoke<{ url: string; anonKey: string; vault: boolean } | null>('remote_config');
  if (!config) return;
  const storage = config.vault ? protectedStorage(localStorage, async (text, seal) => {
    try {
      return await invoke<string>('remote_session', { text, seal });
    } catch (e) {
      set({ state: 'error', error: String(e) });
      throw e;
    }
  }) : undefined;
  client = createClient(config.url, config.anonKey, { auth: { storage } });
  server = config;
  set({ config: true });
  // bez sieci albo bez tej opcji przycisku po prostu nie ma
  void fetch(`${config.url}/auth/v1/settings`, { headers: { apikey: config.anonKey } })
    .then((r) => r.json())
    .then((settings) => set({ github: settings?.external?.github === true }))
    .catch(() => {});
  client.auth.onAuthStateChange((_event, session) => {
    set({ email: session?.user.email ?? null, linked: linkedGithub(session?.user) });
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

/** Logowanie przez GitHub albo (`link`) dołączenie go do zalogowanego konta. `false` po anulowaniu. */
export async function github(link: boolean): Promise<boolean> {
  const own = link ? (await client!.auth.getSession()).data.session : undefined;
  if (own === null) throw new Error(t('Sign in first.', 'Najpierw się zaloguj.', 'Primero inicia sesión.'));
  const { auth } = createClient(server!.url, server!.anonKey, { auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'koordo-github' } });
  const session = await withGithub(auth, { start: () => invoke('account_start'), open: (url) => invoke('open_url', { url }), wait: () => invoke('account_wait') }, own);
  if (!session) return false;
  // w trakcie czekania można się było wylogować albo zmienić konto
  if (own && (await client!.auth.getSession()).data.session?.user.id !== own.user.id) return false;
  const { error } = await client!.auth.setSession(session);
  if (error) throw new Error(error.message);
  return true;
}
export const cancelGithub = () => void invoke('account_cancel');

export async function unlinkGithub() {
  const { data, error } = await client!.auth.getUserIdentities();
  if (error) throw new Error(error.message);
  const found = data.identities.find((i) => i.provider === 'github');
  if (found) {
    const { error } = await client!.auth.unlinkIdentity(found);
    if (error) throw new Error(explain(error.code, error.message));
  }
  const fresh = await client!.auth.getUser();
  set({ linked: fresh.error ? null : linkedGithub(fresh.data.user) });
}

export const signOut = () => client?.auth.signOut();

export function setShare(on: boolean) {
  localStorage.setItem('remote', on ? '1' : '0');
  set({ share: on });
  if (!on) return void sync(null);
  void client?.auth.getSession().then(({ data }) => sync(data.session));
}
