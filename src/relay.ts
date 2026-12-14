// The browser's side of online remote work: the same requests as over the local network (`web.ts`), carried by the
// account's private Supabase channel. Only used by the build published on the site (`npm run build:site`).
import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { t } from './i18n.ts';
import { collector, split } from './wire.ts';

const HELLO = 20_000;
const SILENT = 60_000;

let channel: Promise<RealtimeChannel> | undefined;
let state = '';
let seen = 0;
const waiting = new Map<string, (answer: string) => void>();
const join = collector();

async function connect(): Promise<RealtimeChannel> {
  const client = createClient(__REMOTE__!.url, __REMOTE__!.anonKey);
  // the site's login is on the same address, so its session is already here
  const { data } = await client.auth.getSession();
  if (!data.session) {
    location.replace('/login');
    throw new Error(t('Log in first.', 'Najpierw się zaloguj.', 'Primero inicia sesión.'));
  }
  await client.realtime.setAuth(data.session.access_token);
  const open = client.channel(`user:${data.session.user.id}`, { config: { private: true } });
  const hello = () => void open.send({ type: 'broadcast', event: 'hello', payload: {} });
  open.on('broadcast', { event: 'snapshot' }, ({ payload }) => {
    state = JSON.stringify(payload);
    seen = Date.now();
  });
  open.on('broadcast', { event: 'ret' }, ({ payload }) => {
    const answer = waiting.has(payload.id) ? join(payload) : undefined;
    if (answer !== undefined) waiting.get(payload.id)!(answer);
  });
  await new Promise<void>((resolve, reject) =>
    open.subscribe((status) => {
      if (status === 'SUBSCRIBED') resolve();
      else if (status !== 'CLOSED') reject(new Error(t('No connection with the computer.', 'Brak połączenia z komputerem.', 'No hay conexión con el equipo.')));
    }),
  );
  hello();
  setInterval(() => document.hidden || hello(), HELLO);
  return open;
}

export async function askRelay(path: string, body?: unknown): Promise<string> {
  // a failed start is tried again with the next request
  const open = await (channel ??= connect().catch((error) => ((channel = undefined), Promise.reject(error))));
  if (path === '/state') {
    if (!state || Date.now() - seen > SILENT)
      throw new Error(t('Waiting for Koordo on your computer: sign in there with this account and turn on remote work.', 'Czekam na Koordo na komputerze: zaloguj się tam tym kontem i włącz pracę zdalną.', 'Esperando a Koordo en tu equipo: inicia sesión allí con esta cuenta y activa el trabajo a distancia.'));
    return state;
  }
  const id = crypto.randomUUID();
  let timer: number | undefined;
  const answer = new Promise<string>((resolve, reject) => {
    waiting.set(id, resolve);
    // a deploy takes minutes
    timer = window.setTimeout(() => reject(new Error(t('No connection with the computer.', 'Brak połączenia z komputerem.', 'No hay conexión con el equipo.'))), 10 * 60_000);
  }).finally(() => (clearTimeout(timer), waiting.delete(id)));
  const parts = split(JSON.stringify(body));
  for (const [i, part] of parts.entries()) {
    if ((await open.send({ type: 'broadcast', event: 'req', payload: { id, ts: Date.now(), i, n: parts.length, part } })) !== 'ok') throw new Error(t('Not sent. Check the connection.', 'Nie wysłano. Sprawdź połączenie.', 'No enviado. Comprueba la conexión.'));
  }
  return answer;
}
