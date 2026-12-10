// Praca zdalna: ten komputer łączy się z Supabase i przez prywatny kanał pokazuje przeglądarce czat. Agenci dalej chodzą tutaj.
import { createClient, type RealtimeChannel, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { invoke } from '@tauri-apps/api/core';
import { useSyncExternalStore } from 'react';
import type { Shot } from './state.ts';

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
let source: (() => Shot) | undefined;
let timer: number | undefined;
/** Kiedy przeglądarka ostatnio dała znak życia; bez niej nic nie wysyłamy. */
let viewer = 0;
const WATCHING = 60_000;

/** Co wysyłamy przeglądarce, gdy ktoś patrzy. */
export const setSource = (fn: () => Shot) => void (source = fn);

function publish() {
  if (status.state === 'online' && channel && source && Date.now() - viewer < WATCHING) void channel.send({ type: 'broadcast', event: 'snapshot', payload: source() });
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
  channel.subscribe((state, error) => {
    if (state === 'SUBSCRIBED') set({ state: 'online', error: '' });
    else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') set({ state: 'error', error: error?.message ?? state });
  });
}

/** Raz przy starcie: bez `remote.json` praca zdalna po prostu nie jest dostępna. */
export async function init() {
  const config = await invoke<{ url: string; anonKey: string } | null>('remote_config');
  if (!config || client) return;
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
