import { identify } from './diagnostics.ts';
import { getVersion } from '@tauri-apps/api/app';
// Praca zdalna online: ten komputer łączy się z Supabase i przez prywatny kanał pokazuje przeglądarce czat oraz przyjmuje
// z niej polecenia. Agenci dalej chodzą tutaj. Druga strona kanału jest w `relay.ts`.
import { allowed, channelSpec, protectedStorage } from './remotePolicy.ts';
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { invoke } from './invoke.ts';
import { listen } from '@tauri-apps/api/event';
import { useSyncExternalStore } from 'react';
import { accountLogin, providers, type Provider } from './accountLogin.ts';
import type { InstagramRequest, InstagramResult } from './instagramLogin.ts';
import { t } from './i18n.ts';
import { collector, split, type Part } from './wire.ts';

export type Remote = { config: boolean; email: string | null; share: boolean; state: 'off' | 'connecting' | 'online' | 'error'; error: string; friends?: FriendsData; /** rośnie, gdy serwer dał znać o zmianie u znajomych */ news: number };

let status: Remote = { config: false, email: null, share: localStorage.getItem('remote') === '1', state: 'off', error: '', news: 0 };
const listeners = new Set<() => void>();
const set = (patch: Partial<Remote>) => {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
};
export const useRemote = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => status);

export type MetaInfo = {
  page?: string; link?: string; username?: string; expires?: number; agents?: boolean; issue?: string; published?: boolean;
  url?: string; pages?: { page: string; username?: string; choice: string }[];
  draft?: { id: string; target: 'facebook' | 'instagram'; text: string; image?: string };
};

export function metaRequest(folder: string) {
  const owner = status.email;
  const key = 'koordo.meta.' + folder;
  return async (action: string, args: Record<string, unknown> = {}, signal?: AbortSignal): Promise<MetaInfo> => {
    if (!client || !owner || owner !== status.email) throw Error('session');
    let project = localStorage.getItem(key);
    if (!project) {
      project = crypto.randomUUID();
      localStorage.setItem(key, project);
    }
    const { data, error, response } = await client.functions.invoke<MetaInfo>('meta-connect', { body: { ...args, action, project }, signal });
    if (response?.status === 404) return { issue: 'setup' };
    if (error || !data || owner !== status.email) throw Error('connection');
    if (!data.issue && !data.pages && !data.url) {
      if (data.agents) localStorage.setItem(key+'.mcp', '1');
      else localStorage.removeItem(key+'.mcp');
    }
    return data;
  };
}

// Agents receive only a short-lived project grant, never a Facebook or Supabase token.
export async function metaSession(folder: string, readOnly: boolean) {
  const key = 'koordo.meta.' + folder;
  const project = localStorage.getItem(key);
  const owner = status.email;
  if (!project || !owner || !client || !localStorage.getItem(key+'.mcp') || server.url.replace(/\/$/,'') !== 'https://ojhgrbcfranralodgjao.supabase.co') return null;
  try {
    const { data } = await client.functions.invoke<{ read?: string; draft?: string }>('meta-connect', {
      body: { action: 'session', project, readOnly }, signal: AbortSignal.timeout(4500),
    });
    return data?.read && owner === status.email ? { read:data.read, draft:data.draft } : null;
  } catch { return null; }
}

export function instagramRequest(folder: string): InstagramRequest {
  const owner = status.email;
  return async (action, args) => {
    if (!client || !owner || owner !== status.email) throw Error(t('Sign in to Koordo.', 'Zaloguj się do Koordo.', 'Inicia sesión en Koordo.'));
    const key = 'koordo.instagram.' + folder;
    let project = localStorage.getItem(key);
    if (!project) {
      project = crypto.randomUUID();
      localStorage.setItem(key, project);
    }
    const { data, error, response } = await client.functions.invoke<InstagramResult>('instagram-oauth', { body: { action, project, ...args } });
    if (response?.status === 404) return { issue: 'missing' };
    if (error || !data) throw Error(t('Instagram connection unavailable. Try again later.', 'Połączenie z Instagramem jest niedostępne. Spróbuj później.', 'Conexión con Instagram no disponible. Inténtalo más tarde.'));
    return data;
  };
}

let client: SupabaseClient | undefined;
let server: { url: string; anonKey: string };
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
  server = config;
  client = createClient(config.url, config.anonKey, { auth: { storage } });
  set({ config: true });
  const version = await getVersion().catch(() => '0.0.0');
  client.auth.onAuthStateChange((_event, session) => {
    identify(client!, session?.user.id ?? '', version);
    set({ email: session?.user.email ?? null });
    void sync(session);
    void meet(session?.user.id);
  });
}

let person: string | undefined;
let inbox: RealtimeChannel | undefined;
let beat: number | undefined;
/** Znajomi: znak życia co minutę i kanał, którym serwer mówi „coś się zmieniło, zapytaj jeszcze raz”. */
async function meet(id?: string) {
  // to samo konto: odświeżony token albo powrót do okna
  if (id === person) return;
  person = id;
  clearInterval(beat);
  if (inbox) void client!.removeChannel(inbox);
  inbox = undefined;
  set({ friends: undefined });
  if (!id) return;
  const news = () => friends('list').then(() => set({ news: status.news + 1 }), console.error);
  // serwer bez czatu nie zna `here`
  const here = () => friends('here').then(() => set({ news: status.news + 1 }), news);
  beat = window.setInterval(here, 60_000);
  await here();
  if (person !== id) return;
  inbox = client!.channel('inbox:' + id, { config: { private: true } });
  inbox.on('broadcast', { event: 'changed' }, () => void news()).subscribe();
}

export async function availableProviders(signal: AbortSignal) {
  const response = await fetch(server.url + '/auth/v1/settings', { signal, headers: { apikey: server.anonKey } });
  if (!response.ok) throw new Error();
  const { external } = await response.json();
  return Object.fromEntries(Object.keys(providers).map((id) => [id, external[id] === true])) as Record<Provider, boolean>;
}

export async function socialSignIn(provider: Provider, signal: AbortSignal) {
  // Osobny klient trzyma PKCE w pamięci, bez zmiany obsługi potwierdzeń e-mail.
  const { auth } = createClient(server.url, server.anonKey, { auth: {
    flowType: 'pkce', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'koordo-account',
  } });
  const session = await accountLogin(provider, auth, {
    start: () => invoke('account_start'), open: (url) => invoke('open_url', { url }),
    wait: () => invoke('account_wait'), cancel: () => invoke('account_cancel'),
  }, signal);
  signal.throwIfAborted();
  const { error } = await client!.auth.setSession(session);
  if (error) throw error;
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

export async function signOut() {
  // znajomi od razu widzą, że nas nie ma; bez sieci i tak się wylogowujemy
  await friends('bye').catch(() => {});
  await client?.auth.signOut();
}

export type FriendsData = {
  handle: string | null;
  issue: 'taken' | 'unknown' | 'self' | 'exists' | null;
  /** „Nie przeszkadzać”; brak pola: serwer nie ma jeszcze czatu */
  hidden?: boolean;
  links: { handle: string; state: 'friend' | 'received' | 'sent'; online?: boolean; unread?: number }[];
};
export type FriendMessage = { id: number; mine: boolean; text: string; at: string };
export type FriendAction = 'list' | 'register' | 'invite' | 'accept' | 'decline' | 'cancel' | 'remove' | 'here' | 'bye' | 'hide' | 'show';

export async function friends(operation: FriendAction, target = ''): Promise<FriendsData> {
  const id = person;
  const { data, error } = await client!.rpc('koordo_friends', { operation, target });
  if (error) throw error;
  if (id === person) set({ friends: data ?? undefined });
  return data;
}

/** Ostatnie wiadomości ze znajomym, od razu oznaczone jako przeczytane; z `body` najpierw wysyła. */
export async function friendChat(target: string, body?: string): Promise<FriendMessage[]> {
  const { data, error } = await client!.rpc('koordo_chat', { target, body: body ?? null });
  if (error) throw error;
  const list = status.friends;
  if (list) set({ friends: { ...list, links: list.links.map((l) => (l.handle === target ? { ...l, unread: 0 } : l)) } });
  return data ?? [];
}

export function setShare(on: boolean) {
  localStorage.setItem('remote', on ? '1' : '0');
  set({ share: on });
  if (!on) return void sync(null);
  void client?.auth.getSession().then(({ data }) => sync(data.session));
}
