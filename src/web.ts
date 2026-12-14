// The same app opened in a browser, used to work on the computer from elsewhere. There is no Tauri here: every
// command and chat action goes to the computer (over the local network, or through `relay.ts` on the site).
// Import this before anything that uses Tauri.
import { t } from './i18n.ts';
import { askRelay } from './relay.ts';

export const web = typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window);

const key = web ? location.hash.slice(1) : '';
const askLan = async (path: string, body?: unknown) => {
  // commands such as a deploy take minutes
  const answer = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-Key': key }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(body ? 10 * 60_000 : 10_000) });
  if (answer.status === 401) throw new Error(key ? t('This link is old. Scan the code again.', 'Ten link jest stary. Zeskanuj kod jeszcze raz.', 'Este enlace es antiguo. Vuelve a escanear el código.') : t('The address is incomplete: it also needs the part after #.', 'Adres jest niepełny: potrzebna jest też część po #.', 'La dirección está incompleta: falta también la parte que va después de #.'));
  if (!answer.ok) throw new Error(t('No connection with the computer.', 'Brak połączenia z komputerem.', 'No hay conexión con el equipo.'));
  return answer.text();
};
const ask = web && __REMOTE__ ? askRelay : askLan;

/** The computer does it and answers with what it got; an error comes back as the same text as on the computer. */
async function request(body: unknown): Promise<unknown> {
  const { value, error } = JSON.parse(await ask('/call', body)) as { value?: unknown; error?: string };
  if (error !== undefined) throw error;
  return value;
}

if (web) {
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      transformCallback: () => 0,
      invoke: async (cmd: string, args: { url?: string }) => {
        if (cmd === 'open_url') return void window.open(args.url, '_blank', 'noopener');
        return request({ cmd, args });
      },
    },
  });
}

/** Asks the computer for its state every two seconds; `got` runs only when something changed. */
export function watch(got: (text: string) => void, problem: (message: string) => void) {
  let last = '';
  let timer: number;
  let stopped = false;
  const tick = async () => {
    try {
      if (!document.hidden) {
        const text = await ask('/state');
        problem('');
        if (text !== last && !stopped) got((last = text));
      }
    } catch (error) {
      problem(error instanceof Error && error.name === 'Error' ? error.message : t('No connection with the computer.', 'Brak połączenia z komputerem.', 'No hay conexión con el equipo.'));
    }
    if (!stopped) timer = window.setTimeout(tick, 2000);
  };
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** A click that changes something: the computer does it, and the result comes back with the next state. */
export const act = (name: string, ...args: unknown[]) =>
  request({ act: name, args }).then(
    () => true,
    (error: unknown) => (alert(error instanceof Error ? error.message : String(error)), false),
  );
